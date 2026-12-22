// Encabezado en link_send, opt-in con SIELAY_LINK_SEND_HEADERS.
// La variable lista los encabezados separados por «|»; «#k» marca dónde va un número, que es opcional.
// Ej.: SIELAY_LINK_SEND_HEADERS='DECISIÓN #k|AVANCE|ALERTA|DUDA #k'. Vacía o ausente: el texto sale tal cual.
// ENCARGO #k vale siempre que la regla esté puesta: quien encarga primero no tiene número.
// Un mensaje sin encabezado nunca se niega: sale con NEUTRAL_HEADER en la primera línea y quien lo mandó
// recibe un aviso. El neutro no es AVANCE (un AVANCE no se contesta y puede no despertar) ni DECISIÓN:
// un encabezado puesto por el mod nunca registra una decisión ni da una autorización.

export const NEUTRAL_HEADER = 'MENSAJE'
const BUILT_IN = ['ENCARGO #k']
const NUMBER_ASKED = 'DECISIÓN'

const escape = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const END = '(?![\\p{L}\\p{N}])'

/**
 * @typedef {{ labels: string[], re: RegExp, bare: RegExp }} HeaderRule
 *   re: a header at the start, with or without its number; bare: a header that takes `#k` written without it
 */

/**
 * @param {string | undefined | null} spec the variable's value
 * @param {{ builtIn?: boolean }} [opts] builtIn adds ENCARGO #k (link_send); the quiet rule reads the variable alone
 * @returns {HeaderRule | null} the rule, or null when the variable is empty
 */
export function parseSendHeaders(spec, { builtIn = false } = {}) {
  const own = String(spec ?? '').split('|').map(s => s.trim()).filter(Boolean)
  if (own.length === 0) return null
  const labels = builtIn ? [...own, ...BUILT_IN.filter(b => !own.includes(b))] : own
  const word = (/** @type {string} */ l) => escape(l.replace(/\s*#k/g, '')).replace(/\s+/g, '\\s+')
  const alts = labels.map(l => (l.includes('#k') ? `${word(l)}(?:\\s*#\\d+)?` : word(l)))
  const numbered = labels.filter(l => l.includes('#k')).map(word)
  return {
    labels,
    re: new RegExp(`^(?:${alts.join('|')})${END}`, 'u'),
    bare: new RegExp(numbered.length ? `^(${numbered.join('|')})${END}(?!\\s*#\\d)` : '(?!)', 'u'),
  }
}

/**
 * @param {string} text the message body
 * @param {HeaderRule | null} rule
 * @returns {{ text: string, notice: string | null }} the text to send and a one-line notice for the sender, if any
 */
export function applySendHeader(text, rule) {
  const body = String(text)
  if (!rule) return { text: body, notice: null }
  const first = body.split('\n').map(l => l.trim()).find(Boolean) ?? ''
  if (rule.re.test(first)) {
    const bare = rule.bare.exec(first)
    const asked = bare && bare[1].replace(/\s+/g, ' ') === NUMBER_ASKED
    return { text: body, notice: asked ? `Salió como ${NUMBER_ASKED} sin número: el #k lo da el coordinador; si no te lo dio, no lo inventes.` : null }
  }
  const names = rule.labels.map(l => `«${l}»`).join(', ')
  return {
    text: `${NEUTRAL_HEADER}\n${body}`,
    notice: `Salió con «${NEUTRAL_HEADER}» porque la primera línea no traía encabezado (${names}; #k solo si te lo dieron).`,
  }
}
