// Encabezado en link_send, opt-in con SIELAY_LINK_SEND_HEADERS.
// La variable lista los encabezados separados por «|»; «#k» marca dónde va un número.
// Ej.: SIELAY_LINK_SEND_HEADERS='DECISIÓN #k|AVANCE|ALERTA|DUDA #k'. Vacía o ausente: el texto sale tal cual.
// En link_send (builtIn) el número es opcional, salvo en DECISIÓN: el freno del checkpoint solo reclama
// una primera línea que empieza con `DECISIÓN #k` (o `DECISION #k`) en mayúsculas, sin nada delante. Toda
// otra forma de DECISIÓN (sin número, con markdown, cita o emoji delante, en minúsculas, sin acento o con
// el acento suelto) se niega, porque el freno no la vería y la decisión se perdería en el /clear.
// La regla de espera lee la variable sola y pide el número, con un espacio antes del #, como en la 1.23.0.
// ENCARGO #k vale siempre que la regla esté puesta: quien encarga primero no tiene número.
// Un mensaje sin encabezado nunca se niega: sale con NEUTRAL_HEADER en la primera línea y quien lo mandó
// recibe un aviso. El neutro no es AVANCE (un AVANCE no se contesta y puede no despertar) ni DECISIÓN:
// un encabezado puesto por el mod nunca registra una decisión ni da una autorización.

export const NEUTRAL_HEADER = 'MENSAJE'
const BUILT_IN = ['ENCARGO #k']

const escape = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const END = '(?![\\p{L}\\p{N}])'
const NUMBER = `\\s*#\\d+${END}`
const NUMBER_SPACED = `\\s+#\\d+${END}`
// Cualquier DECISIÓN al principio de la primera línea, aunque lleve signos delante o el acento suelto.
const ANY_DECISION = /^[^\p{L}\p{N}]*decisi(?:ó|o\u0301?)n(?![\p{L}\p{N}])/iu
// La única que el freno del checkpoint reconoce y reclama.
const CLAIMABLE_DECISION = new RegExp(`^DECISI[ÓO]N${NUMBER}`, 'u')
const NEUTRAL_FIRST = new RegExp(`^${NEUTRAL_HEADER}${END}`, 'u')

/**
 * @typedef {{ labels: string[], re: RegExp }} HeaderRule
 *   re: a header at the start, with or without its number
 */

/**
 * @param {string | undefined | null} spec the variable's value
 * @param {{ builtIn?: boolean }} [opts] builtIn (link_send) adds ENCARGO #k and makes the number optional;
 *   the quiet rule reads the variable alone and requires the number
 * @returns {HeaderRule | null} the rule, or null when the variable is empty
 */
export function parseSendHeaders(spec, { builtIn = false } = {}) {
  const own = String(spec ?? '').split('|').map(s => s.trim()).filter(Boolean)
  if (own.length === 0) return null
  const labels = builtIn ? [...own, ...BUILT_IN.filter(b => !own.includes(b))] : own
  const word = (/** @type {string} */ l) => escape(l.replace(/\s*#k/g, '')).replace(/\s+/g, '\\s+')
  const alts = labels.map(l => (!l.includes('#k') ? `${word(l)}${END}` : builtIn ? `${word(l)}(?:${NUMBER}|${END})` : `${word(l)}${NUMBER_SPACED}`))
  return { labels, re: new RegExp(`^(?:${alts.join('|')})`, 'u') }
}

/**
 * @param {string} text the message body
 * @param {HeaderRule | null} rule
 * @returns {{ text: string, notice: string | null, deny?: string }} the text to send and a one-line notice for
 *   the sender, if any; deny when the message must not go out
 */
export function applySendHeader(text, rule) {
  const body = String(text)
  if (!rule) return { text: body, notice: null }
  const first = body.split('\n').map(l => l.trim()).find(Boolean) ?? ''
  if (ANY_DECISION.test(first) && !(CLAIMABLE_DECISION.test(first) && rule.re.test(first))) {
    return {
      text: body,
      notice: null,
      deny: 'DECISIÓN sin número o con otra forma no sale por link_send: escribe `DECISIÓN #k` al principio de la primera línea, en mayúsculas y sin formato. Si te toca numerarla, mándala como `DECISIÓN #k` y anótala en la libreta. Si contesta una DUDA, respóndela con link_reply en esa conversación, con su #k; si es trabajo nuevo, mándalo como ENCARGO.',
    }
  }
  if (rule.re.test(first)) return { text: body, notice: null }
  if (NEUTRAL_FIRST.test(first)) return { text: body, notice: null }
  const names = rule.labels.map(l => `«${l}»`).join(', ')
  return {
    text: `${NEUTRAL_HEADER}\n${body}`,
    notice: `Salió con «${NEUTRAL_HEADER}» porque la primera línea no traía encabezado (${names}; #k solo si te lo dieron).`,
  }
}
