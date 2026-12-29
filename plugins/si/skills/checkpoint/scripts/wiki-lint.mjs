#!/usr/bin/env node
// Revisa la wiki de un repo con las reglas de wiki-reglas.mjs y solo avisa:
// sale con 0 aunque haya avisos (2 si no pudo leer la wiki). Sin red ni IA.
//   node wiki-lint.mjs --repo <dir> [--semanal] [--dias 90] [--json]
//   node wiki-lint.mjs --wiki <ruta> [--bitacora git] [...]
// Con --repo, la ruta sale de la línea `- Wiki: <ruta>` de `## Cierre de sesión`
// del CLAUDE.md del repo, y `- Bitácora: git` apaga la revisión de log.md. --semanal agrega huérfanas y páginas viejas.
import { readFileSync, readdirSync, statSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { revisarWiki } from './wiki-reglas.mjs';

const MAX_PAGINAS = 2000;
const MAX_BYTES = 1 << 20;

/** Líneas opcionales del contrato de cierre que tocan la wiki y las skills. */
export function contratoWiki(claudeMd) {
  const lineas = String(claudeMd).split('\n');
  const ini = lineas.findIndex((l) => /^##\s+Cierre de sesión\s*$/i.test(l));
  const out = { wiki: null, skills: null, docsObligatorio: false, bitacora: 'log' };
  if (ini < 0) return out;
  for (const l of lineas.slice(ini + 1)) {
    if (/^##\s/.test(l)) break;
    const m = /^\s*-\s+([^:]+):\s*(.*?)\s*$/.exec(l);
    if (!m) continue;
    const k = m[1].trim().toLowerCase();
    const v = m[2].replace(/^`|`$/g, '').trim();
    if (k === 'wiki' && v) out.wiki = v;
    else if (k === 'skills' && v) out.skills = v;
    // `Bitácora: git` = la historia sale de git y no se exige log.md (evita choques en la merge queue).
    else if (k === 'bitácora' || k === 'bitacora') out.bitacora = /^git$/i.test(v) ? 'git' : 'log';
    else if (k === 'docs al terminar') out.docsObligatorio = /^obligatorio\b/i.test(v);
  }
  return out;
}

/** Junta las páginas .md bajo la wiki (sin carpetas ocultas ni symlinks). */
export function leerPaginas(dir) {
  const paginas = new Map();
  const pila = [dir];
  while (pila.length) {
    const d = pila.pop();
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) pila.push(p);
      else if (e.isFile() && e.name.toLowerCase().endsWith('.md') && statSync(p).size <= MAX_BYTES) {
        if (paginas.size >= MAX_PAGINAS) throw new Error(`más de ${MAX_PAGINAS} páginas`);
        paginas.set(relative(dir, p).split(sep).join('/'), readFileSync(p, 'utf8'));
      }
    }
  }
  return paginas;
}

export function hoyLocal(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function formatear(avisos, wiki) {
  if (!avisos.length) return `wiki ${wiki}: sin avisos`;
  const filas = avisos.map((a) => `- ${a.tipo} ${a.archivo}${a.linea ? `:${a.linea}` : ''} — ${a.detalle}`);
  return [`wiki ${wiki}: ${avisos.length} aviso(s)`, ...filas].join('\n');
}

function arg(argv, nombre) {
  const i = argv.indexOf(nombre);
  return i >= 0 ? argv[i + 1] : undefined;
}

export function main(argv = process.argv.slice(2), { log = console.log, err = console.error } = {}) {
  try {
    const repo = arg(argv, '--repo');
    let wiki = arg(argv, '--wiki');
    let bitacora = arg(argv, '--bitacora') === 'git' ? 'git' : 'log';
    if (!wiki && repo) {
      const contrato = contratoWiki(readFileSync(join(repo, 'CLAUDE.md'), 'utf8'));
      wiki = contrato.wiki;
      bitacora = contrato.bitacora;
      if (!wiki) { log('sin línea Wiki: en ## Cierre de sesión; nada que revisar'); return 0; }
      wiki = resolve(repo, wiki);
      // La wiki tiene que quedar dentro del repo que la declara.
      const raiz = realpathSync(repo);
      const real = realpathSync(wiki);
      if (real !== raiz && !real.startsWith(raiz + sep)) { err(`la ruta Wiki: sale del repo (${wiki})`); return 2; }
    }
    if (!wiki) { err('uso: wiki-lint.mjs --repo <dir> | --wiki <ruta> [--semanal] [--dias N] [--bitacora git] [--json]'); return 2; }
    const dias = Number(arg(argv, '--dias') ?? 90);
    const avisos = revisarWiki(leerPaginas(wiki), { hoy: hoyLocal(), semanal: argv.includes('--semanal'), dias: Number.isFinite(dias) && dias > 0 ? dias : 90, bitacora });
    log(argv.includes('--json') ? JSON.stringify({ wiki, avisos }) : formatear(avisos, wiki));
    return 0;
  } catch (e) {
    err(`no pude revisar la wiki: ${e.message}`);
    return 2;
  }
}

// Node resuelve los symlinks del script principal en import.meta.url, no en
// argv[1]: sin realpath en los dos lados, llamado por un enlace no haría nada.
const esPrincipal = () => {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
};

if (esPrincipal()) process.exitCode = main();
