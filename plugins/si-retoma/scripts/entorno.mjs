// Lo que los dos hooks toman del sistema; las pruebas lo reemplazan.
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export function entorno(deps = {}) {
  return {
    home: deps.home ?? os.homedir(),
    io: deps.io ?? fs,
    uid: 'uid' in deps ? deps.uid : process.getuid?.(),
    ahoraMs: deps.ahoraMs ?? Date.now(),
    desdePid: deps.desdePid ?? process.ppid,
    plataforma: deps.plataforma ?? process.platform,
  };
}

/** La salida que entiende Claude Code para meter contexto; vacía si no hay nada que decir. */
export function salida(evento, texto) {
  return texto ? JSON.stringify({ hookSpecificOutput: { hookEventName: evento, additionalContext: texto } }) : '';
}

/** Corre el hook si el archivo se ejecuta directo: lee el JSON de stdin y nunca frena la sesión. */
export function principal(url, evento, fn) {
  if (!process.argv[1] || fileURLToPath(url) !== fs.realpathSync(process.argv[1])) return;
  let crudo = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => { crudo += c; });
  process.stdin.on('end', () => {
    try {
      const out = salida(evento, fn(JSON.parse(crudo || '{}')));
      if (out) process.stdout.write(`${out}\n`);
    } catch { /* un hook roto calla: nunca bloquea el arranque ni el prompt */ }
  });
}
