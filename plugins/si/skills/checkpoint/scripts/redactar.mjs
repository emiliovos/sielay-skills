// Redacción de secretos para todo texto que sale del script (comandos de
// procesos, salida de comandos del descriptor). Se redacta ANTES de recortar:
// recortar primero podría dejar un fragmento de secreto sin reconocer.
import { SALTO, finAutorizacion, finConEspacios, finEnJson, finShell, finTrasDosPuntos, limites } from './valor-secreto.mjs';

const LLAVE = '(?:secret|api|access|private)[_-]?key';
// Lo que PWD y GOOGLE_APPLICATION_CREDENTIALS suelen traer: una ruta o una variable («$2b$…» y «$argon2…» son hashes). Y el
// modo de fetch: { credentials: 'same-origin' }.
const RUTA_O_MODO = '(?:~|\\.{0,2}/|\\$(?!\\d|argon)|(?:same-origin|omit|include)(?![\\w-]))';
// Un número corto, en «pass=12 fail=0» o {"hotkeys":12}.
const CUENTA = '\\\\*["\']?[ \\t]*[:?]?[:=][ \\t]*\\d{1,4}(?![^\\s,;)}\\]])';
const SECRETO = `(?:${[
  `token|password|passwd|passphrase|contrase[ñn]a|${LLAVE}|secret`,
  // «DB_PASS: x» sí; «After tests pass: x» y «bypass: x» son prosa, y «tests_pass: 12» es una cuenta.
  '(?<=[a-z0-9]_)(?<!\\btests_)pass(?!\\w)',
  // DB_PWD es una contraseña aunque empiece como una ruta.
  '(?<=[a-z0-9]_)pwd(?!\\w)',
  `(?:pwd|credentials?)(?!\\w{0,64}\\\\{0,8}["']?(?:[ \\t]*[=:]{1,2}(?:\\*\\*)?)?[ \\t]*\\\\{0,8}["']?${RUTA_O_MODO})`,
  // En plural solo si el valor es una lista, un objeto o una cadena: «secrets: 12» es una cuenta.
  `(?:password|passphrase|contrase[ñn]a|secret|pwd|${LLAVE})s(?=\\\\*["']?[ \\t]*:[ \\t]*[[{"'\\\\])`,
  // «passkey: la registra cada persona» y «hotkey: x» son prosa. Con «=» o con comillas ya es una clave con su valor. «key»
  // sola nombra cualquier cosa ({"key":"SIE-12"}, <li key={id}>), salvo en la query de una URL.
  `(?:(?<=[\\w?&-])key|(?:(?<=[\\w-])keys|pass)(?!${CUENTA}))(?!\\w)(?=\\\\*["'][ \\t]*:|[ \\t]*:[ \\t]*\\\\*["']|[ \\t]*[:?]?=)`,
].join('|')})`;
// En «TOKEN=Bearer x» el secreto es x. También en `Bearer x`, con acentos graves.
const ESQUEMA = '(?:`?(?:Bearer|Basic)[ \\t]+)?';
// «true-x» sí es un valor.
const NO_ES_VALOR = '(?!(?:null|true|false)\\b(?![^\\s\\w,;/|]\\w))';

// Cada regla es [expresión, reemplazo] o, si el valor lo mide valor-secreto.mjs, [clave, reemplazo, función]. Las claves
// entre comillas van primero: ahí se sabe dónde acaba el valor, y las demás reglas ya no lo parten. Una clave como "TOKEN_DB"
// cuenta si su valor es una cadena: {"token_count":12} se queda.
const REGLAS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[redactado]'],
  [new RegExp(`((?:${SECRETO}(?:_\\w{0,64}(?=\\\\*["'][ \\t]*:[ \\t]*\\\\*["']))?|authorization|x-auth)\\\\*["'][ \\t]*:[ \\t]*)${NO_ES_VALOR}${ESQUEMA}`, 'gi'), '$1[redactado]', finEnJson],
  [/(\/\/)[^\s\/:@]*:[^\s\/@]+@/g, '$1[redactado]@'],
  [new RegExp(`Authorization[ \\t]*:(?:${SALTO})?((?:Bearer|Basic)${SALTO})?`, 'gi'), 'Authorization: [redactado]', finAutorizacion],
  [new RegExp(`\\bX-[\\w-]{0,80}?(?:key|token|secret|auth)[\\w-]{0,40}[ \\t]*:(?:${SALTO})?${ESQUEMA}`, 'gi'), 'X-Auth: [redactado]', finShell],
  [/(\s-u\s+)(?=\S+:)/g, '$1[redactado]', finShell],
  // Tras un espacio, otra bandera no es el valor: «--password --host db1». «--no-password» no lleva valor.
  [new RegExp(`(--(?!no-)[\\w-]{0,40}(?:${SECRETO}|(?<!by)pass|key))(?:=|[ \\t]+(?!--))${ESQUEMA}`, 'gi'), '$1=[redactado]', finShell],
  [/(\bsshpass[ \t]+-p[ \t]*)/g, '$1[redactado]', finShell],
  [new RegExp(`Bearer${SALTO}`, 'g'), 'Bearer [redactado]', finShell],
  // «max_tokens=4096» es una cuenta.
  [new RegExp(`(?!tokens[ \\t]*=[ \\t]*\\d+(?![^\\s,;)}\\]&]))(${SECRETO}\\w{0,64})([ \\t]*)[:?]?=([ \\t]*)${ESQUEMA}`, 'gi'), '$1=[redactado]', (t, i, lim, bloques, m) => (m[2] || m[3] ? finConEspacios : finShell)(t, i, lim, bloques)],
  // «password: x» y «API_KEY: x». El nombre termina en la palabra: «Tokens: 150 K» es una cuenta, no un secreto. Un valor
  // vacío o booleano se deja. «**Token:** x» sí se tapa; «**Token**: x» no: en los handoffs reales esa forma es prosa.
  [new RegExp(`(${SECRETO}[ \\t]*:(?!=)(?:\\*\\*)?[ \\t]*)${NO_ES_VALOR}${ESQUEMA}`, 'gi'), '$1[redactado]', finTrasDosPuntos],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, '[redactado]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, '[redactado]'],
  [/\bsk-[A-Za-z0-9-]{20,}/g, '[redactado]'],
  [/\b(AKIA|ASIA)[0-9A-Z]{16}/g, '[redactado]'],
  [/\bxox[abpr]-[A-Za-z0-9-]{10,}/g, '[redactado]'],
  [/\beyJ[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9_-]+)*/g, '[redactado]'],
  [/[A-Za-z0-9_-]{32,}/g, '[redactado]'],
];

function taparValores(t, clave, reemplazo, fin) {
  const limite = limites(t);
  const bloques = { fin: new Map(), pasos: 4 * t.length };
  let salida = '';
  let copiado = 0;
  clave.lastIndex = 0;
  for (let m = clave.exec(t); m; m = clave.exec(t)) {
    const inicio = clave.lastIndex;
    const lim = limite(inicio);
    const final = lim > inicio ? fin(t, inicio, lim, bloques, m) : inicio;
    if (final <= inicio) continue;
    salida += t.slice(copiado, m.index) + reemplazo.replace('$1', () => m[1]);
    copiado = final;
    clave.lastIndex = final;
  }
  return salida + t.slice(copiado);
}

export function redactar(texto) {
  let t = String(texto ?? '');
  for (const [re, por, fin] of REGLAS) t = fin ? taparValores(t, re, por, fin) : t.replace(re, por);
  return t;
}

export function recortar(texto, max = 160) {
  const t = String(texto).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
