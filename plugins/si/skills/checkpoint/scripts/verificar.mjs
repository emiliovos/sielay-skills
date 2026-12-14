// --verificar: compara el bloque ENTORNO VIVO de un handoff con los procesos
// de ahora. Solo clasifica; no mata nada.
import { SIN_COMANDO } from './procesos.mjs';

const TOLERANCIA_MS = 2000; // el handoff guarda el inicio al segundo
const VIGIA = /\s*\((?:vig[ií]a|rearmar):\s*(s[ií]|no)\)\s*$/i;

// Frases con las que un handoff dice que alguien dio el sí (sin acentos y en minúsculas). Un id al lado la vuelve verificable.
const FRASES_DE_APROBACION = [
  /\baprob(?:o|ado|ada|aron)\b/, /\bautoriz(?:o|ado|ada)\b/, /\bdijo que si\b/, /\bdio (?:el|su) si\b/,
  /\b(?:tiene|tienes|con) (?:el|su) si\b/, /\bvisto bueno\b/, /\bluz verde\b/, /\baut#(?!\d)/,
];
const CON_ID = /aut#\d+|popup:\S+|mensaje:[0-9a-f-]{8,}/;
const sinAcentos = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Las aprobaciones que cita un handoff: `citadas` son los `aut#N` (se verifican con la herramienta de autorizaciones
 * del repo antes de actuar sobre ellos) y `sinId` las líneas que suenan a aprobación sin ningún id: no conceden nada.
 */
export function aprobacionesDelHandoff(texto) {
  const citadas = [...new Set(String(texto ?? '').match(/aut#\d+/g) ?? [])];
  const sinId = [];
  for (const l of String(texto ?? '').split('\n')) {
    const n = sinAcentos(l);
    if (FRASES_DE_APROBACION.some((re) => re.test(n)) && !CON_ID.test(n)) sinId.push(l.trim().slice(0, 160));
  }
  return { citadas, sinId: [...new Set(sinId)] };
}

export function parseHandoff(texto) {
  const lineas = texto.split('\n');
  const aprobaciones = aprobacionesDelHandoff(texto);
  const ini = lineas.findIndex((l) => /^##\s+ENTORNO VIVO\b/i.test(l));
  if (ini < 0) return { desde: null, filas: [], bloque: false, aprobaciones };
  const cab = /\((\d{4}-\d\d-\d\dT[\d:.]+Z)\)/.exec(lineas[ini]);
  const desde = cab ? Date.parse(cab[1]) : NaN;
  const filas = [];
  for (const l of lineas.slice(ini + 1)) {
    if (/^##\s/.test(l)) break;
    const m = /^\s*-\s+pid\s+(\d+)\s+·\s+inicio\s+(\S+)\s+·\s*(.*)$/.exec(l);
    if (!m) continue;
    const v = VIGIA.exec(m[3]);
    filas.push({
      pid: Number(m[1]),
      inicioMs: Date.parse(m[2]),
      comando: m[3].replace(VIGIA, '').trim(),
      vigia: v ? /^s/i.test(v[1]) : null,
    });
  }
  return { desde: Number.isFinite(desde) ? desde : null, filas, bloque: true, aprobaciones };
}

const mismoInicio = (a, b) => Number.isFinite(a) && Math.abs(a - b) <= TOLERANCIA_MS;

export function verificar({ filas, desde, tabla, procesos, claudePid, aprobaciones = { citadas: [], sinId: [] } }) {
  const porPid = new Map(tabla.map((p) => [p.pid, p]));
  const vivaIgual = (f) => {
    const p = porPid.get(f.pid);
    return p && mismoInicio(f.inicioMs, p.inicioMs) ? p : null;
  };
  // Un pid vivo con otro inicio es un pid reciclado: el original murió.
  const muertos = filas.filter((f) => !vivaIgual(f)).map((f) => ({ pid: f.pid, comando: f.comando }));
  // Huérfano: hijo del claude actual anterior al handoff, o que el handoff
  // ya nombra con el mismo pid e inicio (un vigía del mismo minuto del handoff).
  const filaDe = (p) => filas.find((f) => f.pid === p.pid && mismoInicio(f.inicioMs, Date.parse(p.inicio)));
  const esHuerfano = (p) => Date.parse(p.inicio) < desde || Boolean(filaDe(p));
  const huerfanos = procesos.filter(esHuerfano).map((p) => ({
    pid: p.pid, inicio: p.inicio, tipo: p.tipo, comando: p.comando, vigia: filaDe(p)?.vigia ?? null,
  }));
  const porComando = new Map();
  for (const p of procesos) {
    if (p.comando === SIN_COMANDO) continue;
    porComando.set(p.comando, [...(porComando.get(p.comando) ?? []), p.pid]);
  }
  const duplicados = [...porComando].filter(([, pids]) => pids.length > 1).map(([comando, pids]) => ({ comando, pids }));
  const nuevos = procesos.filter((p) => !esHuerfano(p)).map((p) => ({ pid: p.pid, inicio: p.inicio, comando: p.comando }));
  // Vivos con el mismo inicio pero que no cuelgan de este claude: de otra
  // sesión o de otro árbol. Solo se reportan; nunca se detienen.
  const vivos_ajenos = filas.map(vivaIgual).filter((p) => p && p.ppid !== claudePid)
    .map((p) => ({ pid: p.pid, inicio: new Date(p.inicioMs).toISOString().replace('.000Z', 'Z'),
      comando: filas.find((f) => f.pid === p.pid).comando }));
  // Una aprobación citada en un handoff no es una aprobación: se lista para verificarla, y lo que no trae id no vale.
  const aprobaciones_sin_verificar = [
    ...aprobaciones.citadas.map((id) => ({ id, estado: 'sin verificar' })),
    ...aprobaciones.sinId.map((frase) => ({ frase, estado: 'sin id: no concede nada' })),
  ];
  return { desde: new Date(desde).toISOString().replace('.000Z', 'Z'), muertos, huerfanos, duplicados, nuevos, vivos_ajenos, aprobaciones_sin_verificar };
}

export function hayHallazgos(v) {
  return v.muertos.length + v.huerfanos.length + v.duplicados.length + (v.aprobaciones_sin_verificar?.length ?? 0) > 0;
}
