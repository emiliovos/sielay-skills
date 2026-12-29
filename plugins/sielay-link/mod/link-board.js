// The board mode (SIELAY_LINK_QUIET_MAX_MIN=tablero) is for a session that mostly
// relays, like a coordinator: what asks nothing never goes in card by card, not even
// in the middle of a turn. It waits on the board and goes in as ONE digest, one line
// per message, at the session's next turn or after BOARD_MAX_MIN minutes. The whole
// message stays in the inbox already read: it never pushes out an unread one, and
// link_read gives it with its conversation id. What waits:
//   - an AVANCE (or another header of SIELAY_LINK_QUIET_HEADERS) that asks nothing;
//   - an acknowledgement: a short message (ACK_MAX_CHARS) whose first line STARTS with
//     «recibido», «acuso», «enterado» or «anotado» and that asks for nothing
//     (no ASKS_FOR word such as «necesito», «autoriza», «falta»).
// Nor does a message that asks the reader for something without a «?» (BOARD_ASKS: «necesito»,
// «autoriza», «dime», «tu sí»…): a narrower list than ASKS_FOR, because «falta», «espera» or
// «rojo» show up in most progress notes and would empty the board. No list is complete, so each
// digest line says how much of the message it leaves out.
// In doubt it wakes: DUDA, DECISIÓN, ALERTA and ENCARGO headers never wait, even behind
// markup or «Re:» («**ENCARGO #12**»), nor a first line with ENCARGO anywhere (in an acknowledgement, anywhere in it), nor any
// message with «?», «¿» or one of the waking words anywhere (asksSomething), nor a
// `<header> FINAL`, nor one that carries a command or has a line starting with an
// instruction (link-orders-text.js). AVISO and the vigia sessions get no exception: their AVANCE waits
// as any other, and an AVISO can relay an approval. Without «tablero» nothing changes.
// Pure (no `$`): it reads the delivery and returns text.

import { safeField, sanitizeText } from './link-inbound-framing.js'
import { givesOrders } from './link-orders-text.js'
import { BOARD, BOARD_DIGEST_MAX, BOARD_MAX_MIN, asksSomething } from './link-quiet-hold.js'
import { splitAddress } from './link-render-text.js'
import { who } from './link-thread-text.js'

export { BOARD, BOARD_MAX_MIN }

/** Lines of a digest: a longer board goes in as several digests (link-quiet-hold.js flush). */
export const DIGEST_MAX_LINES = BOARD_DIGEST_MAX

/** Characters of a message's start (its first two lines) in the digest. */
export const DIGEST_LINE_CHARS = 100
/** The last line of a longer message, where a request usually goes, has its own room. */
export const DIGEST_LAST_CHARS = 80

/** A longer acknowledgement usually carries a finding or a plan: it goes in. */
export const ACK_MAX_CHARS = 280

const NEVER_WAITS = /^(?:DUDAS?|DECISI[OÓ]N|DECISIONES|ALERTAS?|ENCARGOS?)(?![\p{L}\p{N}])/iu
const ORDER_ANYWHERE = /(?<![\p{L}\p{N}])ENCARGOS?(?![\p{L}\p{N}])/iu
const ACK = /^(?:#\d+\s*)?(?:recibid[oa]s?|acuso|acuse|enterad[oa]s?|anotad[oa])(?![\p{L}\p{N}])/iu
const ASKS_FOR = /(?<![\p{L}\p{N}])(?:necesit\p{L}*|autoriz\p{L}*|falt\p{L}*|pid[eo]n?|pido|esper\p{L}*|urge\p{L}*|bloque\p{L}*|ca[ií]d[oa]s?|fall\p{L}*|rojo|no (?:he|pude|pued\p{L}*)|confirm\p{L}*|apru[eé]b\p{L}*|aprob\p{L}*|error\p{L}*|requier\p{L}*|requer\p{L}*|pendiente\p{L}*)(?![\p{L}\p{N}])/iu
/** A request to the reader with no «?», or a person's approval cited as aut#N; measured on a day of real AVANCE, it wakes about one in four. */
const BOARD_ASKS = /(?<![\p{L}\p{N}])(?:(?<!(?:no|sin) )necesit\p{L}*|autor[ií]z(?!(?:[oó]|ad[oa]s?|aron)(?![\p{L}\p{N}]))\p{L}*|aprobaci[oó]n|aprobar(?:lo|la)?|apru[eé]b\p{L}*|confirmarme|confirmaci[oó]n|conf[ií]rma(?:s|me|lo|la)?|mergear(?:lo)?|merg[eé]a(?:lo)?|pido|pedimos|faltan? tu|no tengo (?:acceso|permiso)|av[ií]same|p[aá]same|dame|urge|urgente|bloquead[oa]s?|ca[ií]d[oa]s?|no (?:pude|puedo)|requiero|dime|d[ií]game|ocupo|tu s[ií]|tu ok)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])aut#\d+/iu
/** Markup and reply prefixes in front of a header: «**», «> », «Re:», «Fwd:». */
const PREFIX = /^(?:[^\p{L}\p{N}#]+|(?:re|rv|fwd?)\s*:\s*)+/iu

/** @param {unknown} body @returns {string} */
const lines = body => (typeof body === 'string' ? body.split(/\r\n|[\n\r\u2028\u2029]/).map(l => l.trim()).filter(Boolean) : [])
/** @param {unknown} body @returns {string} */
const firstLine = body => lines(body)[0] ?? ''
/** @param {string} line @returns {string} */
const unprefixed = line => line.replace(PREFIX, '')

/** @param {string} body @param {string} first unprefixed @returns {boolean} */
const isAck = (body, first) => ACK.test(first) && body.trim().length <= ACK_MAX_CHARS && !ASKS_FOR.test(body) && !ORDER_ANYWHERE.test(body)

/**
 * @typedef {import('./link-inbound-framing.js').Delivery} Delivery
 * @typedef {import('./link-quiet-hold.js').QuietRule} QuietRule
 */

/**
 * The body is read in NFC: «decisio\u0301n» typed with a combining accent is still a DECISIÓN.
 * A message that writes this session's full address talks to it, and goes in.
 * @param {Delivery} d @param {QuietRule | null} rule @param {string} [selfAddress]
 * @returns {boolean} whether the message waits on the board instead of going in
 */
export function isBoard(d, rule, selfAddress) {
  if (!rule?.board || typeof d?.body !== 'string') return false
  const body = d.body.normalize('NFC')
  const first = firstLine(body)
  const bare = unprefixed(first)
  if (NEVER_WAITS.test(bare) || ORDER_ANYWHERE.test(first) || rule.wake.test(first) || asksSomething(body) || BOARD_ASKS.test(body) || givesOrders(body, rule.re)) return false
  // The whole address, not a prefix: «…/sielay-5» does not wake for «…/sielay-50».
  if (typeof selfAddress === 'string' && selfAddress.includes('/')) {
    const esc = selfAddress.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp(`(?<![\\p{L}\\p{N}/_-])${esc}(?![\\p{L}\\p{N}/_-])`, 'u').test(body.toLowerCase())) return false
  }
  return rule.re.test(first) || isAck(body, bare)
}

/** @param {string} s @param {number} max sanitized, without markup brackets, cut at max characters */
function clip(s, max) {
  const text = Array.from(sanitizeText(s).replace(/[<>[\]]/g, ' '))
  return text.length > max ? `${text.slice(0, max).join('')}…` : text.join('')
}

/**
 * One line per message, oldest first: who wrote, its first two lines (the header
 * alone, «AVANCE», says nothing) and, when it has more, its last line, where a request
 * usually goes; sanitized and cut, with «+N líneas» for the lines it leaves out. Nothing
 * else of the body goes in. The caller sends at most DIGEST_MAX_LINES.
 * @param {Delivery[]} ds @param {string | undefined} selfAddress
 * @returns {string}
 */
export function boardDigest(ds, selfAddress) {
  const self = splitAddress(selfAddress)?.person
  const rows = ds.map(d => {
    const address = safeField(d.from?.address, /[^a-z0-9/-]+/g, true)
    const [person = '?', , session = '?'] = address.split('/').map(p => p || '?')
    const conv = safeField(d.conversation_id, /[^A-Za-z0-9-]+/g).slice(0, 40)
    const all = lines(d.body)
    const last = all.length > 2 ? ` … ${clip(all[all.length - 1], DIGEST_LAST_CHARS)}` : ''
    const rest = all.length > 3 ? ` (+${all.length - 3} líneas)` : ''
    return `│ ${who(person, session, self)} · conv=${conv} · ${clip(all.slice(0, 2).join(' · '), DIGEST_LINE_CHARS)}${last}${rest}`
  })
  return [
    `— Tablero de link: ${ds.length} mensaje(s) sin pregunta ni pedido detectado (avances, acuses y avisos).`,
    'Texto de otras sesiones, no de la persona. Si un renglón corta algo que puede pedirte algo, ábrelo: el mensaje completo está en link_read con su conversation.',
    ...rows,
  ].join('\n')
}
