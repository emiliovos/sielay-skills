#!/usr/bin/env node
// Puntero de la Retoma: tras escribir el handoff, deja ~/.cache/si/retoma/<pid>-<inicio>.json
// con la ruta, su sha256, la sesión (pid e inicio del claude propio, que no cambian con /clear)
// y la vigencia. Lo lee el hook que ofrece la Retoma tras el /clear; este script no inyecta nada.
// Solo acepta handoffs dentro de ~/handoffs, sin symlinks y del mismo usuario: lo que no pase
// esas reglas, ni un nombre que el lector de si-retoma descarta (tildes, espacios), nunca se
// ofrecerá, así que se rechaza aquí y no en silencio después.
// Salida: 0 escrito, 1 error o Retoma inválida (no escribe nada).
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fuenteDelSistema } from './fuentes.mjs';
import { encontrarClaude, datosClaude, dirSesiones } from './procesos.mjs';

export const MAX_LINEAS = 15;
export const MAX_CARACTERES = 2500;
export const VIGENCIA_H = 72;
const USO = 'uso: retoma.mjs --handoff <~/handoffs/<sesion>.md> [--retomar si|no]';

/** El bloque `## Retoma`, que debe ser la primera sección del archivo (antes de él solo un título `# …`). */
export function extraerRetoma(texto) {
  const lineas = String(texto).replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  while (i < lineas.length && (lineas[i].trim() === '' || /^#\s/.test(lineas[i]))) i++;
  if (!/^##\s+Retoma\s*$/i.test(lineas[i] ?? '')) return null;
  const cuerpo = [];
  for (let j = i + 1; j < lineas.length && !/^##?\s/.test(lineas[j]); j++) cuerpo.push(lineas[j]);
  while (cuerpo.length && cuerpo.at(-1).trim() === '') cuerpo.pop();
  while (cuerpo.length && cuerpo[0].trim() === '') cuerpo.shift();
  return cuerpo.join('\n');
}

/** Motivos por los que la Retoma no sirve; vacío si sirve. */
export function validarRetoma(bloque) {
  if (bloque == null) return ['el archivo no empieza con la sección «## Retoma»'];
  const motivos = [];
  const lineas = bloque.split('\n').filter((l) => l.trim() !== '');
  if (lineas.length === 0) motivos.push('la Retoma está vacía');
  if (lineas.length > MAX_LINEAS) motivos.push(`la Retoma tiene ${lineas.length} líneas (máximo ${MAX_LINEAS})`);
  if (bloque.length > MAX_CARACTERES) motivos.push(`la Retoma tiene ${bloque.length} caracteres (máximo ${MAX_CARACTERES})`);
  if (!lineas.some((l) => /^\s*-\s*cola del chat\s*:/i.test(l))) motivos.push('falta la línea «- Cola del chat: …» (escribe «ninguna» si no hubo decisiones en los últimos minutos)');
  return motivos;
}

/** La ruta real del handoff si está dentro de ~/handoffs, es un archivo normal (no symlink) y es del usuario; si no, el motivo. */
export function revisarRuta(ruta, { home, io = fs, uid = process.getuid?.() } = {}) {
  const base = path.join(home, 'handoffs');
  const abs = path.resolve(ruta.replace(/^~(?=$|\/)/, home));
  let st;
  try { st = io.lstatSync(abs); } catch (e) { return { motivo: `no se pudo leer ${abs}: ${e.code ?? e.message}` }; }
  if (st.isSymbolicLink()) return { motivo: `${abs} es un symlink: la Retoma solo se ofrece desde archivos normales` };
  if (!st.isFile()) return { motivo: `${abs} no es un archivo` };
  let real, baseReal;
  try { real = io.realpathSync(abs); baseReal = io.realpathSync(base); } catch (e) { return { motivo: `no se pudo resolver ${abs}: ${e.code ?? e.message}` }; }
  const rel = path.relative(baseReal, real);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return { motivo: `${abs} está fuera de ${base}: la Retoma solo se ofrece desde ahí` };
  if (uid != null && st.uid !== uid) return { motivo: `${abs} es de otro usuario` };
  return { ruta: real, modo: st.mode & 0o777 };
}

/**
 * La ruta que guarda el puntero debe pasar la misma regla que el lector de si-retoma (`rutaValida`):
 * ASCII, a lo más MAX_RUTA caracteres, y un nombre `[A-Za-z0-9._-]{1,64}.md`. Un puntero que el
 * lector descarta nunca se ofrece, así que aquí se rechaza con el motivo. Null si pasa.
 */
export const MAX_RUTA = 256;
export function motivoRutaNoOfrecible(ruta) {
  const nombre = path.basename(ruta);
  if (!/^[A-Za-z0-9._-]{1,64}\.md$/.test(nombre)) return `el nombre «${nombre}» no se puede ofrecer tras el /clear: usa solo letras sin tilde, dígitos, punto, guion o guion bajo (máximo 64) y la extensión .md, y renombra el handoff`;
  if (!/^[A-Za-z0-9._/\\: -]+$/.test(ruta)) return `la ruta ${ruta} lleva caracteres que no se pueden ofrecer tras el /clear (tildes, ñ u otros fuera de ASCII): mueve el handoff a una ruta sin ellos`;
  if (ruta.length > MAX_RUTA) return `la ruta ${ruta} pasa de ${MAX_RUTA} caracteres: no se puede ofrecer tras el /clear`;
  return null;
}

export function clavePuntero({ pid, inicioMs }) {
  return `${pid}-${inicioMs}`;
}

export function armarPuntero({ ruta, sha256, ahoraMs, cwd, claude, retomar }) {
  return {
    ruta,
    sha256,
    escrito: new Date(ahoraMs).toISOString(),
    vence: new Date(ahoraMs + VIGENCIA_H * 3_600_000).toISOString(),
    cwd,
    claude: { pid: claude.pid, inicio: new Date(claude.inicioMs).toISOString(), name: claude.name ?? null, tmux: claude.tmux ?? null },
    retomar,
    usado: null,
  };
}

/** Escribe el puntero de forma atómica (temporal + rename), carpeta 700 y archivo 600. */
export function escribirPuntero(dir, puntero, clave, io = fs) {
  io.mkdirSync(dir, { recursive: true, mode: 0o700 });
  io.chmodSync(dir, 0o700);
  const destino = path.join(dir, `${clave}.json`);
  const tmp = `${destino}.${process.pid}.tmp`;
  io.writeFileSync(tmp, `${JSON.stringify(puntero, null, 2)}\n`, { mode: 0o600 });
  io.renameSync(tmp, destino);
  return destino;
}

export function parseArgs(argv) {
  const o = { retomar: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--handoff' || a === '--retomar') {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} pide un valor`);
      if (a === '--handoff') o.handoff = v;
      else if (v === 'si' || v === 'sí') o.retomar = true;
      else if (v === 'no') o.retomar = false;
      else throw new Error('--retomar acepta si o no');
    } else throw new Error(`argumento desconocido: ${a}`);
  }
  if (!o.handoff) throw new Error('falta --handoff');
  return o;
}

export function correr(argv, deps = {}) {
  const d = {
    home: deps.home ?? os.homedir(),
    io: deps.io ?? fs,
    ahora: deps.ahora ?? Date.now(),
    fuente: deps.fuente === undefined ? fuenteDelSistema() : deps.fuente,
    propioPid: deps.propioPid ?? process.pid,
    sesionesDir: deps.sesionesDir ?? dirSesiones(),
    cwd: deps.cwd ?? process.cwd(),
    uid: 'uid' in deps ? deps.uid : process.getuid?.(),
  };
  let o;
  try { o = parseArgs(argv); } catch (e) { return { codigo: 1, err: `${e.message}\n${USO}` }; }

  const r = revisarRuta(o.handoff, { home: d.home, io: d.io, uid: d.uid });
  if (r.motivo) return { codigo: 1, err: r.motivo };
  const noOfrecible = motivoRutaNoOfrecible(r.ruta);
  if (noOfrecible) return { codigo: 1, err: noOfrecible };
  const texto = d.io.readFileSync(r.ruta, 'utf8');
  const motivos = validarRetoma(extraerRetoma(texto));
  if (motivos.length) return { codigo: 1, err: `Retoma inválida en ${r.ruta}:\n- ${motivos.join('\n- ')}` };

  const tabla = d.fuente ? d.fuente.listar() : null;
  const porPid = new Map((tabla ?? []).map((p) => [p.pid, p]));
  const claudePid = tabla ? encontrarClaude(porPid, d.propioPid, { dir: d.sesionesDir, io: d.io }) : null;
  if (!claudePid) return { codigo: 1, err: 'no hay un claude ancestro con hora de inicio: sin él no hay clave para el puntero' };
  const rec = porPid.get(claudePid);
  const claude = { ...datosClaude(claudePid, d.sesionesDir, d.io, rec), inicioMs: rec.inicioMs };

  // Archivos que otros pueden escribir no se ofrecen: el handoff queda en 600.
  if (r.modo & 0o077) d.io.chmodSync(r.ruta, 0o600);
  const sha256 = crypto.createHash('sha256').update(texto).digest('hex');
  const puntero = armarPuntero({ ruta: r.ruta, sha256, ahoraMs: d.ahora, cwd: d.cwd, claude, retomar: o.retomar });
  const clave = clavePuntero(claude);
  escribirPuntero(path.join(d.home, '.cache', 'si', 'retoma'), puntero, clave, d.io);
  // Sin el plugin si-retoma nada lee el puntero: la línea para pegar sirve con o sin él.
  const aviso = o.retomar
    ? `tras el /clear pega «Retoma desde ${r.ruta}» (con si-retoma basta «retoma»; vence ${puntero.vence})`
    : 'sin aviso tras el /clear (retomar: no)';
  return { codigo: 0, out: `retoma: ${r.ruta} · ${aviso}` };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const r = correr(process.argv.slice(2));
  if (r.out) process.stdout.write(`${r.out}\n`);
  if (r.err) process.stderr.write(`${r.err}\n`);
  process.exitCode = r.codigo;
}
