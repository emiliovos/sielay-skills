// El usuario y la cookie que recibe curl, renglón por renglón. No se lee el mandato como el shell: en un renglón con «curl»,
// y en los que le siguen hasta un renglón vacío («\» al final, un cuerpo -d de varios renglones), se busca cada -u, -U, -b,
// --user, --proxy-user y --cookie y se tapa su valor. Si las comillas del valor no cierran limpias, vienen escapadas o
// anidadas, se tapa hasta el final del renglón: ante la duda, de más. Nunca cruza un salto de renglón. Corre después de las
// demás reglas y solo agrega a lo que ellas taparon.

// «\ncurl» escrito dentro de un JSON también cuenta.
const CURL = /(?:(?<=\\n)|(?<![\w.-]))curl(?:\.exe)?(?![\w.-])/i;
// La bandera y lo que la separa del valor. «-sSu»: la letra va al final de un grupo de banderas cortas, o pegada al valor.
// Puede ir tras un acento grave o un paréntesis, como en Markdown. El grupo tiene tope: «-dXXXX…b» es el valor de -d.
const BANDERA = /(?<=^|[\s'"`(])(?:--(user|proxy-user|cookie)(?:=|[ \t]+)|-[A-Za-z0-9]{0,8}?([ubU])[ \t]*)/g;
const LARGA = { user: 'u', 'proxy-user': 'u', cookie: 'b' };
// -u y -U sin «:» son solo el usuario. -b sin «=» es el archivo de cookies.
const SECRETO = { u: (v) => v.includes(':'), U: (v) => v.includes(':'), b: (v) => v.includes('=') };

// Dónde acaba el valor que empieza en i, o -1 si no es secreto. «fin» es el final del renglón.
function finValor(r, i, letra, fin) {
  const q = r[i];
  if (q === "'" || q === '"') {
    const k = r.indexOf(q, i + 1);
    if (k < 0) return fin;
    const dentro = r.slice(i + 1, k);
    if ((q === '"' && dentro.includes('\\')) || (k + 1 < fin && !/\s/.test(r[k + 1]))) return fin;
    return SECRETO[letra](dentro) ? k + 1 : -1;
  }
  let k = i;
  while (k < fin && !/\s/.test(r[k])) k++;
  const palabra = r.slice(i, k);
  // «-b a=x; b=y» sin comillas: las demás cookies siguen en el renglón.
  if (/['"\\]/.test(palabra) || (letra === 'b' && palabra.endsWith(';'))) return fin;
  return SECRETO[letra](palabra) ? k : -1;
}

function taparRenglon(r, desde) {
  const fin = r.endsWith('\r') ? r.length - 1 : r.length;
  let salida = r.slice(0, desde);
  let copiado = desde;
  BANDERA.lastIndex = desde;
  for (let m = BANDERA.exec(r); m && m.index < fin; m = BANDERA.exec(r)) {
    const letra = m[1] ? LARGA[m[1]] : m[2];
    const i = BANDERA.lastIndex;
    if (i >= fin) break;
    if (i === m.index + m[0].length && /\s/.test(r[i])) continue;
    const f = finValor(r, i, letra, fin);
    if (f < 0) continue;
    salida += `${r.slice(copiado, i)}[redactado]`;
    copiado = f;
    BANDERA.lastIndex = f;
  }
  return salida + r.slice(copiado);
}

// Otra regla puede haberse comido el «curl»: «TOKEN=$(curl -s --user …)» llega como «TOKEN=[redactado] -s --user …». Si el
// texto original traía curl, un renglón con algo tapado cuenta como de curl desde lo primero que haya: lo tapado o un curl.
const TAPADO = /\[redactado\]/;
export const traeCurl = (t) => CURL.test(String(t));

export function taparCurl(t, original = t) {
  const conCurl = traeCurl(original);
  const renglones = String(t).split('\n');
  let enCurl = false;
  for (let n = 0; n < renglones.length; n++) {
    const r = renglones[n];
    // Lo tapado cuenta solo si va antes del primer curl: «TOKEN=[redactado] -s --user … && curl …».
    const c = CURL.exec(r);
    const x = conCurl ? TAPADO.exec(r) : null;
    const m = c && x ? (x.index < c.index ? x : c) : (c ?? x);
    if (m || enCurl) renglones[n] = taparRenglon(r, m && !enCurl ? m.index + m[0].length : 0);
    enCurl = m !== null || (enCurl && r.trim() !== '');
  }
  return renglones.join('\n');
}
