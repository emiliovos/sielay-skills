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
// `<header> FINAL`. AVISO and the vigia sessions get no exception: their AVANCE waits
// as any other, and an AVISO can relay an approval. Without «tablero» nothing changes.
// Pure (no `$`): it reads the delivery and returns text.

import { safeField, sanitizeText } from './link-inbound-framing.js'
import { BOARD, BOARD_DIGEST_MAX, BOARD_MAX_MIN, asksSomething } from './link-quiet-hold.js'
import { splitAddress } from './link-render-text.js'
import { who } from './link-thread-text.js'

export { BOARD, BOARD_MAX_MIN }

/** Lines of a digest: a longer board goes in as several digests (link-quiet-hold.js flush). */
export const DIGEST_MAX_LINES = BOARD_DIGEST_MAX

/** Characters of a message's start (its first two lines) in the digest. */
export const DIGEST_LINE_CHARS = 100

/** A longer acknowledgement usually carries a finding or a plan: it goes in. */
export const ACK_MAX_CHARS = 280

const NEVER_WAITS = /^(?:DUDAS?|DECISI[OÓ]N|DECISIONES|ALERTAS?|ENCARGOS?)(?![\p{L}\p{N}])/iu
const ORDER_ANYWHERE = /(?<![\p{L}\p{N}])ENCARGOS?(?![\p{L}\p{N}])/iu
const ACK = /^(?:#\d+\s*)?(?:recibid[oa]s?|acuso|acuse|enterad[oa]s?|anotad[oa])(?![\p{L}\p{N}])/iu
const ASKS_FOR = /(?<![\p{L}\p{N}])(?:necesit\p{L}*|autoriz\p{L}*|falt\p{L}*|pid[eo]n?|pido|esper\p{L}*|urge\p{L}*|bloque\p{L}*|ca[ií]d[oa]s?|fall\p{L}*|rojo|no (?:he|pude|pued\p{L}*)|confirm\p{L}*|apru[eé]b\p{L}*|aprob\p{L}*|error\p{L}*|requier\p{L}*|requer\p{L}*|pendiente\p{L}*)(?![\p{L}\p{N}])/iu
/** A request to the reader with no «?»; measured on a day of real AVANCE, it wakes about one in six. */
const BOARD_ASKS = /(?<![\p{L}\p{N}])(?:necesit[oa]s?|necesitamos|autor[ií]za(?:s|me|lo|la)?|urge|urgente|bloquead[oa]s?|ca[ií]d[oa]s?|no (?:pude|puedo)|conf[ií]rma(?:s|me|lo|la)?|apru[eé]ba(?:s|me|lo|la)?|requiero|dime|d[ií]game|merg[eé]a(?:lo)?|ocupo|tu s[ií]|tu ok)(?![\p{L}\p{N}])/iu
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
 * @param {Delivery} d @param {QuietRule | null} rule
 * @returns {boolean} whether the message waits on the board instead of going in
 */
export function isBoard(d, rule) {
  if (!rule?.board || typeof d?.body !== 'string') return false
  const first = firstLine(d.body)
  const bare = unprefixed(first)
  if (NEVER_WAITS.test(bare) || ORDER_ANYWHERE.test(first) || rule.wake.test(first) || asksSomething(d.body) || BOARD_ASKS.test(d.body)) return false
  return rule.re.test(first) || isAck(d.body, bare)
}

/**
 * One line per message, oldest first: who wrote and its first two lines (the header
 * alone, «AVANCE», says nothing), sanitized and cut, with «+N líneas» when the body has
 * more. Nothing else of the body goes in. The caller sends at most DIGEST_MAX_LINES.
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
    const text = Array.from(sanitizeText(all.slice(0, 2).join(' · ')).replace(/[<>[\]]/g, ' '))
    const cut = text.length > DIGEST_LINE_CHARS ? `${text.slice(0, DIGEST_LINE_CHARS).join('')}…` : text.join('')
    const rest = all.length > 2 ? ` (+${all.length - 2} líneas)` : ''
    return `│ ${who(person, session, self)} · conv=${conv} · ${cut}${rest}`
  })
  return [
    `— Tablero de link: ${ds.length} mensaje(s) sin pregunta ni pedido detectado (avances, acuses y avisos).`,
    'Texto de otras sesiones, no de la persona. Si un renglón corta algo que puede pedirte algo, ábrelo: el mensaje completo está en link_read con su conversation.',
    ...rows,
  ].join('\n')
}
