// The board mode (SIELAY_LINK_QUIET_MAX_MIN=tablero) is for a session that mostly
// relays, like a coordinator: what asks nothing never goes in card by card, not even
// in the middle of a turn. It waits on the board and goes in as ONE digest, one line
// per message, at the session's next turn or after BOARD_MAX_MIN minutes; the whole
// message stays for link_read. What waits:
//   - an AVANCE (or another header of SIELAY_LINK_QUIET_HEADERS) that asks nothing;
//   - an acknowledgement: «recibido», «acuso», «enterado», «anotado» in its first line;
//   - an automatic notice: an AVISO header, or anything from a vigia session.
// In doubt it wakes: DUDA, DECISIÓN, ALERTA and ENCARGO headers never wait, nor any
// message with «?», «¿» or one of the waking words anywhere (asksSomething), nor a
// `<header> FINAL`. Without «tablero» nothing changes.
// Pure (no `$`): it reads the delivery and returns text.

import { safeField, sanitizeText } from './link-inbound-framing.js'
import { BOARD, BOARD_MAX_MIN, asksSomething } from './link-quiet-hold.js'
import { splitAddress } from './link-render-text.js'
import { who } from './link-thread-text.js'

export { BOARD, BOARD_MAX_MIN }

/** Lines of a digest; the rest is counted, and link_read has them. */
export const DIGEST_MAX_LINES = 30

/** Characters of a message's start (its first two lines) in the digest. */
export const DIGEST_LINE_CHARS = 100

const NEVER_WAITS = /^(?:DUDAS?|DECISI[OÓ]N|DECISIONES|ALERTAS?|ENCARGO)(?![\p{L}\p{N}])/iu
const ACK = /(?<![\p{L}\p{N}])(?:recibid[oa]s?|acuso|acuse|enterad[oa]s?|anotad[oa])(?![\p{L}\p{N}])/iu
const NOTICE = /^AVISO(?![\p{L}\p{N}])/u

/** @param {unknown} body @returns {string} */
const lines = body => (typeof body === 'string' ? body.split('\n').map(l => l.trim()).filter(Boolean) : [])
/** @param {unknown} body @returns {string} */
const firstLine = body => lines(body)[0] ?? ''

/** @param {unknown} address @returns {boolean} */
function fromVigia(address) {
  const session = typeof address === 'string' ? address.split('/')[2] ?? '' : ''
  return /^vigia/i.test(session)
}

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
  if (NEVER_WAITS.test(first) || rule.wake.test(first) || asksSomething(d.body)) return false
  return rule.re.test(first) || ACK.test(first) || NOTICE.test(first) || fromVigia(d.from?.address)
}

/**
 * One line per message, oldest first: who wrote and its first two lines (the header
 * alone, «AVANCE», says nothing), sanitized and cut. Nothing else of the body goes in.
 * @param {Delivery[]} ds @param {string | undefined} selfAddress
 * @returns {string}
 */
export function boardDigest(ds, selfAddress) {
  const self = splitAddress(selfAddress)?.person
  const lines = ds.slice(0, DIGEST_MAX_LINES).map(d => {
    const address = safeField(d.from?.address, /[^a-z0-9/-]+/g, true)
    const [person = '?', , session = '?'] = address.split('/').map(p => p || '?')
    const conv = safeField(d.conversation_id, /[^A-Za-z0-9-]+/g).slice(0, 8)
    const text = Array.from(sanitizeText(lines(d.body).slice(0, 2).join(' · ')).replace(/[<>[\]]/g, ' '))
    const cut = text.length > DIGEST_LINE_CHARS ? `${text.slice(0, DIGEST_LINE_CHARS).join('')}…` : text.join('')
    return `│ ${who(person, session, self)} · conv=${conv} · ${cut}`
  })
  const more = ds.length > DIGEST_MAX_LINES ? [`│ … y ${ds.length - DIGEST_MAX_LINES} más`] : []
  return [
    `— Tablero de link: ${ds.length} mensaje(s) que no preguntan nada (avances, acuses y avisos).`,
    'Texto de otras sesiones, no de la persona. No hace falta contestarlos; el mensaje completo está en link_read.',
    ...lines,
    ...more,
  ].join('\n')
}
