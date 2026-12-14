// Reglas de la wiki de un repo (línea `Wiki: <ruta>` del contrato de cierre).
// Funciones puras: reciben el texto de cada página y regresan avisos; no leen
// disco ni la hora. Nunca bloquean: el checkpoint y la revisión semanal solo
// reportan lo que encuentran.

// Las siete claves que exigen las wikis de fdash y Tablero360; `sources` y
// `related` se recomiendan, y `related` se revisa en ambos sentidos si está.
export const CLAVES = ['title', 'category', 'last_reviewed', 'status', 'name', 'description', 'metadata.type'];
export const ESPECIALES = new Set(['index.md', 'log.md', 'schema.md', 'readme.md', 'memory.md']);
// Índices de una línea por página: cada renglón `- …` tiene tope de MAX_RENGLON.
const INDICES = new Set(['index.md', 'memory.md']);
export const TIPOS_LOG = ['ingest', 'query', 'lint', 'create', 'archive'];
export const MAX_RENGLON = 200;
const ENTRADA_LOG = new RegExp(`^## \\[(\\d{4}-\\d{2}-\\d{2}) \\d{2}:\\d{2}\\] (?:${TIPOS_LOG.join('|')})\\b`);

const esRaw = (ruta) => ruta.split('/')[0].toLowerCase() === 'raw';
const base = (ruta) => ruta.split('/').pop().replace(/\.md$/i, '');
const limpiar = (v) => v.trim().replace(/^["']|["']$/g, '').trim();
const lista = (v) => {
  const t = v.trim();
  if (!t) return [];
  if (t.startsWith('[') && t.endsWith(']')) return t.slice(1, -1).split(',').map(limpiar).filter(Boolean);
  return [limpiar(t)];
};
// Una referencia (`[[x]]`, `x.md`, `carpeta/x.md`, `x`) se compara por su nombre base.
const clave = (ref) => base(String(ref).replace(/^\[\[|\]\]$/g, '').split('#')[0].split('|')[0].trim()).toLowerCase();

// Encabezado YAML acotado: `clave: valor`, listas con `- x` o `[a, b]`, y un
// nivel de anidado (`metadata:` con `  type: x` → `metadata.type`).
export function leerEncabezado(texto) {
  const lineas = texto.split('\n');
  if (lineas[0]?.trim() !== '---') return null;
  const fin = lineas.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (fin < 0) return null;
  const campos = {};
  let padre = null;
  let ultima = null;
  for (const l of lineas.slice(1, fin)) {
    if (!l.trim() || l.trim().startsWith('#')) continue;
    const item = /^\s*-\s+(.*)$/.exec(l);
    if (item && ultima) { campos[ultima] = [...(Array.isArray(campos[ultima]) ? campos[ultima] : []), limpiar(item[1])]; continue; }
    const m = /^(\s*)([A-Za-z_][\w-]*):\s*(.*)$/.exec(l);
    if (!m) continue;
    const anidado = m[1].length > 0 && padre;
    const nombre = anidado ? `${padre}.${m[2]}` : m[2];
    if (!anidado) padre = m[3].trim() ? null : m[2];
    campos[nombre] = ['sources', 'related'].includes(nombre) ? lista(m[3]) : limpiar(m[3]);
    ultima = nombre;
  }
  return { campos, finLinea: fin + 1 };
}

// Ligas internas: `[[x]]` y `](ruta.md)` relativas; se ignoran URLs y anclas solas.
export function ligas(texto) {
  const out = [];
  texto.split('\n').forEach((l, i) => {
    for (const m of l.matchAll(/\[\[([^\]]+)\]\]/g)) out.push({ ref: m[1], linea: i + 1, tipo: 'wiki' });
    for (const m of l.matchAll(/\]\(([^)\s]+\.md)(?:#[^)]*)?\)/gi)) {
      if (!/^[a-z]+:/i.test(m[1])) out.push({ ref: m[1], linea: i + 1, tipo: 'md' });
    }
  });
  return out;
}

function resolverMd(desde, ref) {
  const partes = desde.split('/').slice(0, -1);
  for (const p of ref.split('/')) {
    if (p === '..') partes.pop();
    else if (p && p !== '.') partes.push(p);
  }
  return partes.join('/');
}

/**
 * @param {Map<string,string>} paginas  ruta relativa a la wiki → texto
 * @param {{hoy: string, semanal?: boolean, dias?: number, bitacora?: 'log'|'git'}} opts
 *   hoy en AAAA-MM-DD; con bitacora 'git' la historia sale de git y no se exige log.md
 * @returns {{tipo: string, archivo: string, linea?: number, detalle: string}[]}
 */
export function revisarWiki(paginas, { hoy, semanal = false, dias = 90, bitacora = 'log' }) {
  const avisos = [];
  const aviso = (tipo, archivo, detalle, linea) => avisos.push({ tipo, archivo, ...(linea ? { linea } : {}), detalle });
  // raw/ guarda apuntadores a fuentes inmutables: no se revisa.
  const rutas = [...paginas.keys()].filter((r) => !esRaw(r));
  const normales = rutas.filter((r) => !ESPECIALES.has(r.split('/').pop().toLowerCase()));
  const porNombre = new Map();
  const enc = new Map();
  for (const r of normales) {
    porNombre.set(base(r).toLowerCase(), r);
    const e = leerEncabezado(paginas.get(r));
    enc.set(r, e);
    if (e?.campos.name) porNombre.set(String(e.campos.name).toLowerCase(), r);
  }
  for (const r of rutas) porNombre.set(base(r).toLowerCase(), porNombre.get(base(r).toLowerCase()) ?? r);

  const entrantes = new Map(normales.map((r) => [r, 0]));
  for (const r of rutas) {
    for (const lg of ligas(paginas.get(r))) {
      const destino = lg.tipo === 'md' ? (paginas.has(resolverMd(r, lg.ref)) ? resolverMd(r, lg.ref) : null) : porNombre.get(clave(lg.ref));
      if (!destino) { aviso('liga-rota', r, `no existe ${lg.ref}`, lg.linea); continue; }
      if (destino !== r && entrantes.has(destino) && !ESPECIALES.has(r.split('/').pop().toLowerCase())) entrantes.set(destino, entrantes.get(destino) + 1);
    }
  }

  const indice = rutas.find((r) => r.toLowerCase() === 'index.md');
  const textoIndice = indice ? paginas.get(indice) : null;
  const enIndice = new Set(textoIndice ? ligas(textoIndice).map((lg) => (lg.tipo === 'md' ? resolverMd(indice, lg.ref) : porNombre.get(clave(lg.ref)))) : []);
  if (!indice) aviso('sin-indice', 'index.md', 'la wiki no tiene index.md');

  for (const r of normales) {
    const e = enc.get(r);
    if (!e) aviso('sin-encabezado', r, 'la página no abre con un encabezado --- … ---', 1);
    else {
      const faltan = CLAVES.filter((k) => e.campos[k] === undefined || (typeof e.campos[k] === 'string' && !e.campos[k]));
      if (faltan.length) aviso('claves-faltantes', r, `faltan: ${faltan.join(', ')}`, 1);
      if (e.campos.name && String(e.campos.name) !== base(r)) aviso('name-distinto', r, `name «${e.campos.name}» y el archivo «${base(r)}» no coinciden`, 1);
      for (const rel of Array.isArray(e.campos.related) ? e.campos.related : []) {
        const otra = porNombre.get(clave(rel));
        if (!otra || !enc.get(otra)) continue;
        const vuelta = (enc.get(otra).campos.related ?? []).map(clave);
        if (!vuelta.includes(base(r).toLowerCase()) && !vuelta.includes(String(e.campos.name ?? '').toLowerCase())) {
          aviso('related-sin-vuelta', r, `${base(otra)} no la lista en su related`, 1);
        }
      }
      if (semanal && /^\d{4}-\d{2}-\d{2}/.test(String(e.campos.last_reviewed ?? ''))) {
        const edad = (Date.parse(hoy) - Date.parse(String(e.campos.last_reviewed).slice(0, 10))) / 86400000;
        if (edad > dias) aviso('vieja', r, `last_reviewed hace ${Math.floor(edad)} días (tope ${dias})`, 1);
      }
    }
    if (textoIndice && !enIndice.has(r)) aviso('fuera-del-indice', r, 'index.md no la liga');
    if (semanal && entrantes.get(r) === 0) aviso('huerfana', r, 'ninguna otra página la liga');
  }

  for (const r of rutas.filter((x) => INDICES.has(x.toLowerCase()))) {
    paginas.get(r).split('\n').forEach((l, i) => {
      if (l.startsWith('- ') && l.length > MAX_RENGLON) aviso('renglon-largo', r, `${l.length} caracteres (tope ${MAX_RENGLON})`, i + 1);
    });
  }

  if (bitacora === 'git') return avisos;
  const log = rutas.find((r) => r.toLowerCase() === 'log.md');
  if (!log) aviso('sin-log', 'log.md', 'la wiki no tiene log.md');
  else {
    const entradas = paginas.get(log).split('\n').map((l, i) => ({ l, i })).filter(({ l }) => l.startsWith('## '));
    for (const { l, i } of entradas) {
      if (!ENTRADA_LOG.test(l)) aviso('log-formato', log, `usa «## [AAAA-MM-DD HH:MM] ${TIPOS_LOG.join('|')}»`, i + 1);
    }
    if (!entradas.some(({ l }) => ENTRADA_LOG.exec(l)?.[1] === hoy)) aviso('log-sin-hoy', log, `no hay entrada del ${hoy}`);
  }
  return avisos;
}
