// Dónde termina un valor secreto. Lo decide un recorrido, no una expresión: hay que saltar comillas escapadas y llaves
// anidadas sin costo exponencial. Un valor que no cierra no dice dónde acaba: se tapa de más, nunca de menos.
//
// Cada función recibe el texto, dónde empieza el valor, su límite y los bloques ya medidos de ese texto, y regresa dónde
// acaba (lo mismo si no hay valor).

const BLANCO = /\s/;
const BLANCOS = /[ \t\r]*/y;
const SANGRIA = /[ \t]*/y;
const PALABRA = /\S*/y;
const SUELTO_EN_JSON = /[^\s,}\]]*/y;
const RENGLON_JSON = /[ \t]*(?:\\*["']|[{}[\],\r\n]|-?\d[\d.eE+-]*[ \t]*(?:[,}\]\r\n]|$)|(?:true|false|null)\b|$)/y;
// Donde empieza otra parte de un reporte: un punto de lista, un título, una cita o un bloque de código.
const PUNTO = '(?:[-*+>]|#+|\\d{1,3}[.)])[ \\t]|```';
const PUNTO_AQUI = new RegExp(PUNTO, 'y');
// El renglón que sigue a «password:», si lleva algo que no es otro punto del reporte.
const SIGUIENTE = new RegExp(`\\r?\\n[ \\t]*(?!\\s|${PUNTO})`, 'y');
// Una sola palabra en su renglón. Una frase, otra clave («name:») o una raya no son el valor.
const PALABRA_SOLA = /(?=\S*[A-Za-z0-9])(?!\S*:(?:\s|$)|(?:null|true|false)[,;]?(?:\s|$))\S+(?=[ \t\r]*(?:\n|$))/y;
// «password: |», el valor de YAML que va en los renglones de abajo.
const BLOQUE_YAML = /[|>][+-]?\d?[+-]?[ \t]*(?:#[^\n]*)?\r?\n/y;
// Entre dos palabras de una cabecera. Cruza de renglón, pero no se lleva el punto que sigue en un reporte.
export const SALTO = `\\s+(?!\\s|${PUNTO})`;
const SALTO_AQUI = new RegExp(SALTO, 'y');
// Lo que sigue a una comilla que cierra. Ante cualquier otra cosa, la comilla abre o es parte del valor.
const TRAS_CERRAR = /$|[\s,;)}\]`]|[.:!?](?:\s|$)/y;
const SIGUE_JSON = /[}\]]+[\s,]|,[ \t]*[\\"'{[]/y;
// Una comilla simple dentro de otra en shell: ssh h 'PASSWORD='\''a b'\'' cmd'
const SIMPLE_ANIDADA = "'\\''";

const cumple = (re, t, i) => {
  re.lastIndex = i;
  return re.test(t);
};
const hasta = (re, t, i) => (cumple(re, t, i) ? re.lastIndex : i);
const finRenglon = (t, i) => {
  const j = t.indexOf('\n', i);
  return j < 0 ? t.length : j;
};
const esComilla = (c) => c === '"' || c === "'";
const trasBarras = (t, i) => {
  let q = i;
  while (t[q] === '\\') q++;
  return q;
};

// En un JSON dentro de otro la comilla lleva barras: ", \" o \\\". Ese número es el nivel de la cadena, y la cierra la
// comilla que no está escapada en su mismo nivel.
const cierra = (barras, nivel) => (barras - nivel) % (2 * nivel + 2) === 0;

// Posición de la comilla que cierra, o -1 si no cierra en su renglón o si antes cierra una cadena de más afuera.
function cierre(t, desde, comilla, nivel) {
  let barras = 0;
  for (let j = desde; j < t.length && t[j] !== '\n'; j++) {
    if (t[j] === '\\') { barras++; continue; }
    if (t[j] === comilla) {
      if (barras < nivel) return -1;
      if (cierra(barras, nivel)) return j;
    }
    barras = 0;
  }
  return -1;
}

// Límite de cada valor: donde cierra la cadena "…" que lo contiene, o Infinity. En {"error":"token: vencido","pr":1} el
// secreto acaba antes de esa comilla. Recorre el texto una vez, así que los valores se piden en orden. Las comillas
// simples no cuentan: una suelta suele ser un apóstrofo.
export function limites(t) {
  let pos = 0;
  let barras = 0;
  let abiertas = [];
  const fin = (a, i) => (a.fin ??= cierre(t, i, '"', a.nivel));
  // Cierra de verdad si después acaba la palabra o cierra también la cadena de afuera: "x \"TOKEN=a\"".
  const cierraBien = (k, i) => {
    const f = fin(abiertas[k], i);
    if (cumple(TRAS_CERRAR, t, f + 1)) return true;
    return k > 0 && fin(abiertas[k - 1], i) - abiertas[k - 1].nivel === f + 1 && cierraBien(k - 1, i);
  };
  return (i) => {
    for (; pos < i; pos++) {
      if (t[pos] === '\\') { barras++; continue; }
      if (t[pos] === '\n') abiertas = [];
      else if (t[pos] === '"') {
        while (abiertas.length && barras < abiertas.at(-1).nivel) abiertas.pop();
        if (abiertas.length && cierra(barras, abiertas.at(-1).nivel)) abiertas.pop();
        else abiertas.push({ nivel: barras });
      }
      barras = 0;
    }
    // Una cadena que acabó antes de i ya no contiene el valor.
    const k = abiertas.findLastIndex((a) => fin(a, i) >= i);
    if (k < 0 || !cierraBien(k, i)) return Infinity;
    const { fin: f, nivel } = abiertas[k];
    const lim = f - nivel;
    // Con la comilla pegada a la clave, el valor es vacío en {"cmd":"x --token=","pr":1} y en «el campo "token:" ya se ve»;
    // en 5" TOKEN=" x" la comilla abre el valor.
    return lim > i || cierre(t, f + 1, '"', nivel) < 0 || cumple(SIGUE_JSON, t, f + 1) ? lim : Infinity;
  };
}

// Fin del objeto o la lista que abre en i, o -1 si no cierra. Solo cruza a un renglón que parezca JSON: la lista truncada
// de un reporte no se lleva los puntos que siguen. De paso anota en `bloques` el fin de cada llave que ve: así muchas
// aperturas sin cerrar no recorren el texto una vez cada una. Las que van dentro de una cadena no se anotan: para esas está
// el tope de pasos, y agotado decide la sangría.
function finBloque(t, i, bloques) {
  if (bloques.fin.has(i)) return bloques.fin.get(i);
  if (bloques.pasos <= 0) return -1;
  const abiertos = [];
  let j = i;
  for (; j < t.length; j++) {
    const q = trasBarras(t, j);
    if (esComilla(t[q])) {
      const c = cierre(t, q + 1, t[q], q - j);
      if (c < 0) break;
      j = c;
    } else if (q > j) j = q - 1;
    else if (t[j] === '{' || t[j] === '[') {
      abiertos.push(j);
      bloques.fin.set(j, -1);
    } else if (t[j] === '}' || t[j] === ']') {
      const abre = abiertos.pop();
      if (t[abre] !== (t[j] === '}' ? '{' : '[')) break;
      bloques.fin.set(abre, j + 1);
      if (!abiertos.length) break;
    } else if (t[j] === '\n' && !cumple(RENGLON_JSON, t, j + 1)) break;
  }
  bloques.pasos -= j - i;
  return bloques.fin.get(i);
}

// Un objeto o una lista que no cierra: su renglón, los que siguen con más sangría y, si está, la llave que los cierra. Los
// sub-puntos de un reporte también llevan más sangría, y ahí ya acabó.
function finPorSangria(t, i) {
  const inicio = t.lastIndexOf('\n', i - 1) + 1;
  const base = hasta(SANGRIA, t, inicio) - inicio;
  let fin = finRenglon(t, i);
  for (let r = fin + 1; r < t.length; r = finRenglon(t, r) + 1) {
    const texto = hasta(SANGRIA, t, r);
    if (t[texto] === '\n' || t[texto] === '\r') continue;
    if (texto - r <= base) return texto - r === base && (t[texto] === '}' || t[texto] === ']') ? texto + 1 : fin;
    if (cumple(PUNTO_AQUI, t, texto)) return fin;
    fin = finRenglon(t, r);
  }
  return fin;
}

// Una cadena, un objeto o una lista enteros.
function finCerrado(t, i, lim, bloques) {
  if (t.startsWith(SIMPLE_ANIDADA, i)) {
    const fin = finRenglon(t, i);
    const c = t.slice(i, fin).indexOf(SIMPLE_ANIDADA, SIMPLE_ANIDADA.length);
    return c < 0 ? fin : i + c + SIMPLE_ANIDADA.length;
  }
  const q = trasBarras(t, i);
  if (esComilla(t[q])) {
    const c = cierre(t, q + 1, t[q], q - i);
    return c < 0 || c >= lim ? finRenglon(t, i) : c + 1;
  }
  if (t[i] !== '{' && t[i] !== '[') return i;
  const fin = finBloque(t, i, bloques);
  return fin < 0 || fin > lim ? finPorSangria(t, i) : fin;
}

// El resto de la palabra. En shell sigue pegada tras la comilla que cierra: 'a'"'"'b' es un solo valor. Si una comilla abre
// a media palabra y lleva espacios (TOKEN=a,PASSWORD="b c"), se tapa todo el renglón. Una " sin una cadena que la contenga
// (lim es Infinity) siempre abre; una ' ante un espacio se toma como la que cierra: ssh h 'TOKEN=a' x.
function finPegado(t, desde, lim) {
  let j = desde;
  while (j < lim && j < t.length && !BLANCO.test(t[j])) {
    const q = trasBarras(t, j);
    if (q >= t.length || t[q] === '\n' || t[q] === '\r') return q;
    const abre = esComilla(t[q]) && q + 1 < lim && ((t[q] === '"' && lim === Infinity) || !cumple(TRAS_CERRAR, t, q + 1));
    if (!abre) {
      j = Math.min(q + 1, lim);
      continue;
    }
    const c = cierre(t, q + 1, t[q], q - j);
    if (c < 0 || c >= lim || BLANCO.test(t.slice(q + 1, c))) return finRenglon(t, j);
    j = c + 1;
  }
  return j;
}

// Un valor en el renglón que sigue a su clave: una cadena o una sola palabra.
function finTrasSalto(t, i) {
  const j = hasta(SIGUIENTE, t, i);
  if (j === i) return i;
  const q = trasBarras(t, j);
  if (esComilla(t[q])) {
    const c = cierre(t, q + 1, t[q], q - j);
    return c < 0 ? finRenglon(t, j) : c + 1;
  }
  const fin = hasta(PALABRA_SOLA, t, j);
  return fin > j ? fin : i;
}

// Un valor en la línea de comandos.
export const finShell = (t, i, lim, bloques) => finPegado(t, finCerrado(t, i, lim, bloques), lim);

// «TOKEN = x»: sin comillas ni llaves solo cuenta la última palabra del renglón o la que va antes de un comentario; «token = x
// cambia» es prosa.
export function finConEspacios(t, i, lim, bloques) {
  if (t[i] === '=') return i;
  if (esComilla(t[trasBarras(t, i)]) || t[i] === '{' || t[i] === '[') return finShell(t, i, lim, bloques);
  const fin = Math.min(hasta(PALABRA, t, i), lim);
  const sigue = hasta(BLANCOS, t, fin);
  return sigue >= lim || sigue >= t.length || '\n#;'.includes(t[sigue]) ? fin : i;
}

// «password: x», también en un objeto: {token: 'x', pr: 1} conserva lo que sigue a la coma.
export function finTrasDosPuntos(t, i, lim, bloques) {
  if (cumple(BLOQUE_YAML, t, i)) return finPorSangria(t, i);
  const abajo = finTrasSalto(t, i);
  if (abajo > i) return abajo;
  const fin = finCerrado(t, i, lim, bloques);
  return fin > i && ',}]'.includes(t[fin] ?? ' ') ? fin : finPegado(t, fin, lim);
}

// Lo que sigue a una coma en un renglón de Set-Cookie (como las junta fetch) o a un «;» con espacio antes: otra cookie, también
// vacía («old=; Max-Age=0, sid=x»). Una palabra sin «=» ya es prosa.
const OTRA_COOKIE = /[ \t]*(?=["']?[^\s=;,:"'\\]{1,128}=)/y;
const SEPARADOR = /[ \t]+[;,]/y;
// La fecha de Expires lleva una coma propia («Expires=Wed, 21 Oct 2015 07:28:00 GMT»): llega hasta el siguiente «;» o «,».
// Anclada al principio de la pareja para no probar desde cada «expires=» pegado.
const EXPIRES = /(?:^|;)expires=[^\s;,]*,$/i;
// Una pareja que acaba en «=», «:» o en el esquema («token=Bearer») tiene el valor después de un espacio.
const VALOR_APARTE = /(?:[=:]|\b(?:bearer|basic))$/i;
const ANTES_DEL_VALOR = /[ \t]+(?=\S)/y;
const RESTO_FECHA = /[^;,\n]*/y;
// Tras un «;», una palabra sin «=» que no es atributo ya no es cookie: «sid=; -u ana:x» o «… GMT; token = x». Puede ser una
// bandera o un nombre con su clave detrás.
const NO_ES_PAREJA = /^(?!(?:secure|httponly|partitioned)[;,]?$)[^=]+$/i;
// Si el renglón acaba en algo que espera su valor abajo («token:», «-u», «{»), tapar el renglón dejaría la clave de abajo en
// claro: ahí se deja que las otras reglas la lean.
const VALOR_ABAJO = /(?:[:={[|>]|-u|bearer|basic)[ \t\r]*$/i;

// «Cookie: a=x; b=y»: todas las parejas, no solo la primera. En «Set-Cookie: a=x; Path=/, b=y» también la segunda cookie.
export function finCookie(t, i, lim, bloques) {
  if (esComilla(t[trasBarras(t, i)])) return finTrasDosPuntos(t, i, lim, bloques);
  let desde = i;
  let ultima = i;
  let fin = finPegado(t, i, lim);
  while (fin < lim && fin > desde) {
    if (EXPIRES.test(t.slice(desde, fin))) {
      const f = Math.min(hasta(RESTO_FECHA, t, fin), lim);
      if (f >= lim || !';,'.includes(t[f] ?? '\n')) return f;
      fin = f + 1;
    }
    if (!';,'.includes(t[fin - 1])) {
      if (!cumple(SEPARADOR, t, fin) || !cumple(OTRA_COOKIE, t, SEPARADOR.lastIndex)) break;
      fin = SEPARADOR.lastIndex;
    }
    if (t[fin - 1] === ';') desde = hasta(SANGRIA, t, fin);
    else if (cumple(OTRA_COOKIE, t, fin)) desde = OTRA_COOKIE.lastIndex;
    else break;
    if (desde >= lim) break;
    const sigue = finPegado(t, desde, lim);
    if (sigue <= desde) break;
    ultima = desde;
    fin = sigue;
  }
  const aparte = fin < lim && VALOR_APARTE.test(t.slice(ultima, fin)) && cumple(ANTES_DEL_VALOR, t, fin);
  if (aparte || (ultima > i && fin < lim && NO_ES_PAREJA.test(t.slice(ultima, fin)))) {
    // No se sabe hasta dónde llega ese valor («sid=a== -u ana:x») ni qué lleva la palabra que no es cookie: se tapa hasta el
    // final del renglón.
    let salto = t.indexOf('\n', fin);
    if (salto < 0) salto = t.length;
    else if (t[salto - 1] === '\r') salto--;
    if (!aparte && VALOR_ABAJO.test(t.slice(Math.max(fin, salto - 40), salto))) return fin;
    return Math.min(salto, Math.max(lim, fin));
  }
  return fin;
}

// El valor de una clave entre comillas: el resto del JSON se conserva, salvo que tras el valor no siga un JSON.
export function finEnJson(t, i, lim, bloques) {
  const abajo = finTrasSalto(t, i);
  if (abajo > i) return abajo;
  const fin = finCerrado(t, i, lim, bloques);
  if (fin === i) return Math.min(hasta(SUELTO_EN_JSON, t, i), lim);
  return fin >= lim || cumple(TRAS_CERRAR, t, fin) ? fin : finRenglon(t, fin);
}

// «Authorization: x y»: si el esquema no es conocido, el secreto puede ser la segunda palabra.
export function finAutorizacion(t, i, lim, bloques, m) {
  const fin = finTrasDosPuntos(t, i, lim, bloques);
  if (m[1] || fin >= lim || esComilla(t[trasBarras(t, i)]) || esComilla(t[fin - 1])) return fin;
  return finPegado(t, hasta(SALTO_AQUI, t, fin), lim);
}
