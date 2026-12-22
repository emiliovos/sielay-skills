// What the link tools answer in words: the hub's refusal codes in Spanish,
// the note after a send and the answer for a conversation that already ended.
// Pure.

import { ADDRESS } from './link-tool-address.js'
import { neutralizeBody } from './link-inbound-framing.js'
import { hhmm } from './link-threads.js'

/** @type {Record<string, string>} */
export const CODE_MESSAGES = {
  turn_cap: 'La conversación llegó a su tope de turnos. Un admin puede extenderla desde el dashboard; si no, termina aquí.',
  pair_budget: 'Este par agotó su presupuesto de turnos (30 en 6 h). Espera o pide a un admin que lo revise.',
  pair_cooldown: 'Una conversación de este par llegó al tope hace poco: espera 30 min antes de abrir otra.',
  conversation_closed: 'Esa conversación está cerrada. Abre una nueva con link_send si hace falta.',
  not_paired: 'No estás emparejado con esa sesión. Un admin tiene que crear el par.',
  unknown_peer: 'No existe esa dirección. Revisa las disponibles con link_peers.',
  too_large: 'El mensaje pasa de 16 KB. Resúmelo o divídelo.',
  invalid: 'El hub rechazó el mensaje por formato inválido.',
  forbidden: 'Solo una sesión de una persona admin puede vigilar ramas con link_watch.',
  peer_send_only: 'Esa sesión solo envía (es un script sin buzón); no le contestes.',
  too_many_sessions: 'Esta máquina llegó a su tope de sesiones: 16 en línea a la vez, o más de 200 sesiones nuevas en 7 días. Cierra una, reusa una sesión (mismo nombre y carpeta), o pide a un admin que revise.',
}

/** The hub rejects a held message nobody released within this long (HELD_TTL_MS in the hub's link-sweeper-maintenance-queries.js). */
export const HELD_TTL_MS = 24 * 3600 * 1000

/**
 * The reason a hub refusal gives in words (`message`), as one neutral line, or undefined.
 * @param {unknown} v
 * @returns {string | undefined}
 */
export function hubReason(v) {
  if (typeof v !== 'string') return undefined
  const line = neutralizeBody(v).replace(/\s+/g, ' ').trim().slice(0, 300)
  return line || undefined
}

/** @typedef {{ now?: number, origin?: string }} SendContext when the send went out, and the hub's origin */

/**
 * Where a held message is released and when the hub drops it. The hub's answer carries no created_at,
 * so the 24 h count from the send: minutes off at most.
 * @param {SendContext} ctx
 * @returns {string}
 */
function heldNote({ now, origin }) {
  const where = typeof origin === 'string' && /^https?:\/\/[^\s/]+$/.test(origin) ? `${origin}/pendientes` : '/pendientes'
  const until = typeof now === 'number' && Number.isFinite(now) ? hhmm(now + HELD_TTL_MS) : ''
  return `espera que un admin lo libere en ${where}; si nadie lo libera, vence ${until ? `mañana a las ${until}` : 'en 24 h'}`
}

/** Where a 409 link_paused says sielay-link is off (`scope`). */
const PAUSE_SCOPES = Object.freeze({
  person: 'para una de las personas',
  line: 'en la línea entre esas dos máquinas',
  device: 'en una de las dos máquinas',
  session: 'en una de las dos terminales',
})

/**
 * @param {unknown} err
 * @returns {string}
 */
export function describeHubError(err) {
  const e = /** @type {{ kind?: string, code?: string, field?: string, scope?: string, message?: string, successor?: string, owner?: string, hubMessage?: string }} */ (err ?? {})
  if (e.code === 'peer_closed') return closedPeerNote(e)
  if (e.code === 'link_paused') {
    // own keys only: a scope like "toString" never reaches Object.prototype
    const where = e.scope && Object.hasOwn(PAUSE_SCOPES, e.scope) ? PAUSE_SCOPES[/** @type {keyof typeof PAUSE_SCOPES} */ (e.scope)] : 'para esta conversación'
    return `sielay-link está apagado ${where}. Un admin lo prende desde /admin/link o /conexiones; no reintentes.`
  }
  if (e.code === 'invalid' && e.field === 'conversation_id') {
    return 'Esa conversación no es de esta sesión (el hub te ve como otra). Contesta con link_send a la dirección de la otra sesión, sin conversation.'
  }
  if (e.code === 'invalid' && e.field) return `El hub rechazó el campo ${e.field} por formato inválido.`
  // The hub's own words win over the plugin's copy: a hub newer than the plugin explains codes it does not know.
  if (e.kind === 'http' && e.hubMessage) return e.hubMessage
  const known = e.code ? CODE_MESSAGES[e.code] : undefined
  if (known) return known
  if (e.kind === 'paused') return 'sielay-link está apagado en el hub ahora mismo.'
  if (e.kind === 'unauthorized' || e.kind === 'no_token') return 'El token de sielay-link no sirve. Si acabas de correr /up en esta máquina, corre /reload-plugins (no la des de alta otra vez); si no, conéctala con curl -fsSL <hub>/up | bash, o con /link pair <slot> si un admin te dio un slot.'
  if (e.kind === 'rate_limited') return 'El hub pide esperar (demasiadas peticiones). Intenta en un momento.'
  if (e.kind === 'network') return 'No se pudo contactar al hub de sielay-link.'
  return `sielay-link: ${e.message ?? String(err)}`
}

/**
 * A 409 peer_closed: the session took no new work. The model is told where to
 * pass it (the successor) or, without one, whom to ask (the owner, free text
 * the closed session set, so it is neutralized and kept to one short line).
 * @param {{ successor?: string, owner?: string }} e
 * @returns {string}
 */
export function closedPeerNote(e) {
  if (typeof e.successor === 'string' && ADDRESS.test(e.successor)) return `Esa sesión está cerrada; pásalo a ${e.successor}.`
  const owner = typeof e.owner === 'string' ? oneLine(neutralizeBody(e.owner)).slice(0, 80) : ''
  return owner
    ? `Esa sesión está cerrada y no dejó sucesor; pregunta a su dueño: ${owner}.`
    : 'Esa sesión está cerrada y no dejó sucesor; pregunta a su dueño.'
}

/** Why a conversation closed, when the hub does not name who closed it. */
const CLOSED_REASONS = Object.freeze({ idle: 'por inactividad', admin: 'por un admin' })

/**
 * A conversation that already ended is not a failure: the answer the model
 * gets says who closed it and that nothing more is needed.
 * @param {{ closedBy?: string, closedReason?: string }} e
 * @returns {string}
 */
export function closedConversationNote(e) {
  const parts = typeof e.closedBy === 'string' && ADDRESS.test(e.closedBy) ? e.closedBy.split('/') : undefined
  const by = parts ? `${parts[0]}/${parts[2]}` : undefined
  const reason = e.closedReason && Object.hasOwn(CLOSED_REASONS, e.closedReason)
    ? CLOSED_REASONS[/** @type {keyof typeof CLOSED_REASONS} */ (e.closedReason)]
    : undefined
  const how = by ? ` por ${by}` : reason ? ` ${reason}` : ''
  return `Ya cerrada${how} · no hace falta responder\npara seguir, abre otra con link_send`
}

/** Seconds in the largest whole unit a person reads at a glance. @param {number} seconds */
const ageWords = seconds => seconds < 60 ? `${seconds} s` : seconds < 3600 ? `${Math.floor(seconds / 60)} min` : `${Math.floor(seconds / 3600)} h`

/**
 * ` hace N h` for a valid mode-reading age, nothing without one.
 * @param {unknown} seconds
 * @returns {string}
 */
const readingAgo = seconds => Number.isInteger(seconds) && Number(seconds) >= 0 ? ` hace ${ageWords(Number(seconds))}` : ''

/**
 * Why the hub expects a send at the receiver's strip (an unknown reason claims nothing).
 * @param {{ reason?: unknown, mode_age_s?: unknown }} forecast
 * @returns {string}
 */
function stripReason(forecast) {
  if (forecast.reason === 'mode_stale') return ` · sin lectura de modo${readingAgo(forecast.mode_age_s)}`
  if (forecast.reason === 'mode_not_auto') return ' · no está en un modo que corra solo'
  if (forecast.reason === 'pair_off') return ' · el par ya no corre solo'
  return ''
}

// The hub's conversation ids are UUIDs: 36 characters. A shorter one was most likely cut when copied.
const FULL_CONV_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The refusal of a link_reply whose conversation this session does not hold, saying what to do.
 * @param {string} id the conversation the model passed
 * @returns {string}
 */
export function unknownConversation(id) {
  if (!FULL_CONV_ID.test(id)) {
    return `Ese id de conversación parece cortado (${id.length} caracteres; el completo tiene 36). Toma el conv= entero del encabezado del mensaje o de link_read y repite link_reply.`
  }
  return 'Esta sesión ya no tiene guardada esa conversación (pasa tras un /clear o un reinicio). Repite link_reply con to = la dirección de quien te escribió (persona/máquina/sesión; mira link_peers), o usa link_send con to y conversation. El hub comprueba que la conversación sea entre tú y esa dirección.'
}

/**
 * The first line of a send's answer: where it went, which turn of how many,
 * and what happens next (it runs by itself, waits for a person, or is held; an unknown gate claims nothing).
 * @param {{ gate?: string, turn?: unknown, turns_left?: unknown, forecast?: { gate?: unknown, reason?: unknown, mode_age_s?: unknown } }} sent @param {string} to the destination address
 * @param {SendContext} [ctx]
 * @returns {string}
 */
export function sentLine(sent, to, ctx = {}) {
  const { turn, turns_left: left } = sent
  const turns = Number.isInteger(turn) && Number.isInteger(left) ? ` · turno ${turn} de ${Number(turn) + Number(left)}` : ''
  if (sent.gate === 'held') return `Retenido para ${to}${turns} · ${heldNote(ctx)}`
  if (sent.gate === 'auto' && sent.forecast?.gate === 'strip') return `Va a la franja de ${to}${turns}${stripReason(sent.forecast)} · espera que una persona lo acepte`
  if (sent.gate === 'auto') return `Enviado a ${to}${turns} · corre solo`
  if (sent.gate === 'strip') return `En la franja de ${to}${turns} · espera que una persona lo acepte`
  return `Enviado a ${to}${turns}`
}

/**
 * The model's answer to one send: the short line and the conversation id in
 * full on the next one (a reply needs it).
 * @param {{ gate?: string, turn?: unknown, turns_left?: unknown, conversation_id?: unknown }} sent @param {string} to
 * @param {SendContext} [ctx]
 * @returns {string}
 */
export function sendAnswer(sent, to, ctx = {}) {
  const conv = typeof sent.conversation_id === 'string' ? `\nconv=${sent.conversation_id}` : ''
  return `${sentLine(sent, to, ctx)}${conv}`
}

/**
 * One line per recipient of a multi-send: sent (with its conv), already ended,
 * or refused in the same words as a single send.
 * @param {Record<string, any>} r
 * @param {SendContext} [ctx]
 * @returns {string}
 */
export function resultLine(r, ctx = {}) {
  const to = String(r?.to ?? '?')
  if (r?.ok === true) return `${sentLine(r, to, ctx)}${typeof r.conversation_id === 'string' ? ` · conv=${r.conversation_id}` : ''}`
  const why = r?.code === 'conversation_closed'
    ? closedConversationNote({ closedBy: r.closed_by, closedReason: r.closed_reason }).split('\n')[0]
    : describeHubError({ kind: 'http', code: r?.code, field: r?.field, scope: r?.scope, successor: r?.successor, owner: r?.owner, hubMessage: hubReason(r?.message), message: `hub answered ${r?.status ?? '?'}` })
  return `No enviado a ${to}: ${why}`
}

/** A field a session sets cannot forge another row. @param {unknown} v */
const oneLine = v => String(v).replace(/\s+/g, ' ').trim()

/** A disconnected session says so; a connected one only when its mode reading is not fresh. @param {Record<string, unknown>} p */
/** A closed session keeps its name: the row says so and names who takes its work. */
const peerClosure = p => {
  if (!p.closed_at) return null
  return typeof p.successor === 'string' && ADDRESS.test(p.successor) ? `cerrada → ${p.successor}` : 'cerrada'
}

const peerFreshness = p => {
  if (p.online === false) return `desconectada, visto ${p.last_seen_at}`
  return p.mode_fresh === false ? `modo sin lectura${readingAgo(p.mode_age_s)}` : null
}

/**
 * One short row per session, not JSON: this answer stays in the context and is read again every turn.
 * @param {string | undefined} self this session's address
 * @param {Array<Record<string, unknown>>} peers already cleaned
 * @param {string} [machine] keep only that machine's sessions (the address's second part)
 * @returns {string}
 */
export function peersText(self, peers, machine) {
  const wanted = machine?.trim()
  const rows = peers
    .filter(p => !wanted || String(p.address).split('/')[1] === wanted)
    .map(p => [p.address, p.state, p.role, p.mode, p.project, peerClosure(p), peerFreshness(p)].filter(Boolean).map(oneLine).join(' · '))
  return [`tu_direccion: ${self ?? 'sin asignar'}`, 'dirección · estado · rol · modo · proyecto', ...rows].join('\n')
}
