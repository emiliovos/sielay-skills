// Aprobaciones que cita un handoff. Qué cuenta como id de una autorización, y
// con qué herramienta se verifica, lo declara el repo en su «## Cierre de sesión»:
//   - Autorizaciones: <prefijo del id>[; herramienta <nombre>][; también <prefijo>, <prefijo>]
// Sin esa línea no hay revisión de aprobaciones: la skill no conoce los ids de ningún repo.

// Frases con las que un handoff dice que alguien dio el sí (sin acentos y en minúsculas). Un id al lado la vuelve verificable.
const FRASES_DE_APROBACION = [
  /\baprob(?:o|ado|ada|aron)\b/, /\bautoriz(?:o|ado|ada)\b/, /\bdijo que si\b/, /\bdio (?:el|su) si\b/,
  /\b(?:tiene|tienes|con) (?:el|su) si\b/, /\bvisto bueno\b/, /\bluz verde\b/,
];
const PREFIJO = /^\S+$/;
const sinAcentos = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const VACIO = () => ({ citadas: [], sinId: [] });

/**
 * Lee «- Autorizaciones: …» de la sección «## Cierre de sesión». Sin la sección o sin la línea da null
 * (la revisión se salta); una parte que no se entiende es error, igual que la línea Reporte.
 */
export function parseAutorizaciones(texto) {
  const lineas = String(texto ?? '').split('\n');
  const ini = lineas.findIndex((l) => /^##\s+Cierre de sesión\s*$/i.test(l));
  if (ini < 0) return null;
  let valor = null;
  for (const l of lineas.slice(ini + 1)) {
    if (/^##\s/.test(l)) break;
    const m = /^-\s+Autorizaciones:\s*(.*?)\s*$/i.exec(l);
    if (m && valor !== null) throw new Error('la línea Autorizaciones aparece dos veces');
    if (m) valor = m[1];
  }
  if (valor === null) return null;
  const [prefijo, ...resto] = valor.split(';').map((p) => p.trim());
  if (!prefijo || !PREFIJO.test(prefijo)) throw new Error(`Autorizaciones: el prefijo del id va primero y sin espacios: «${valor}»`);
  const r = { prefijo, herramienta: null, tambien: [] };
  for (const parte of resto.filter(Boolean)) {
    const h = /^herramienta\s+(\S+)$/i.exec(parte);
    const t = /^tambi[eé]n\s+(.+)$/i.exec(parte);
    if (h) r.herramienta = h[1];
    else if (t) r.tambien = t[1].split(',').map((p) => p.trim()).filter(Boolean);
    else throw new Error(`Autorizaciones: parte desconocida «${parte}»`);
  }
  if (r.tambien.some((p) => !PREFIJO.test(p))) throw new Error('Autorizaciones: cada prefijo de «también» va sin espacios');
  return r;
}

/**
 * `citadas` son los ids con el prefijo del repo (se verifican con su herramienta antes de actuar sobre ellos) y
 * `sinId` las líneas que suenan a aprobación sin ningún id: no conceden nada. Sin configuración no lista nada.
 */
export function aprobacionesDelHandoff(texto, autorizaciones = null) {
  if (!autorizaciones) return VACIO();
  const t = String(texto ?? '');
  const id = escapar(autorizaciones.prefijo);
  const citadas = [...new Set(t.match(new RegExp(`${id}\\d+`, 'g')) ?? [])];
  // Las frases se comparan sin acentos ni mayúsculas, así que los prefijos también.
  const bajo = (p) => escapar(sinAcentos(p));
  const prefijoSolo = new RegExp(`${bajo(autorizaciones.prefijo)}(?!\\d)`);
  const conId = new RegExp([`${bajo(autorizaciones.prefijo)}\\d+`, ...autorizaciones.tambien.map((p) => `${bajo(p)}\\S+`)].join('|'));
  const sinId = [];
  for (const l of t.split('\n')) {
    const n = sinAcentos(l);
    const suena = FRASES_DE_APROBACION.some((re) => re.test(n)) || prefijoSolo.test(n);
    if (suena && !conId.test(n)) sinId.push(l.trim().slice(0, 160));
  }
  const r = { citadas, sinId: [...new Set(sinId)] };
  if (autorizaciones.herramienta) r.herramienta = autorizaciones.herramienta;
  return r;
}
