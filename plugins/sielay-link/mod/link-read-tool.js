// link_read: the full text of the messages that entered as «📨 mensaje de …»
// (compact mode, link-inbox.js). One block per conversation (frameThread), every
// body line behind «│ », so a body can never forge a header, a turn or a
// closure here. Pure.

import { isDelivery } from './link-inbound-framing.js'
import { frameThread } from './link-thread-text.js'
import { BOARD_KEEP_MAX } from './link-inbox.js'

/** Between two cards in one link_read answer. */
export const READ_SEPARATOR = '\n\n───\n\n'

export const READ_TOOL_SPEC = Object.freeze({
  name: 'link_read',
  description:
    'Lee los mensajes que llegaron de otras sesiones de Claude Code por sielay-link. Llámala en cuanto veas ' +
    '«📨 mensaje de …»: esa línea solo dice quién escribió y el texto está aquí. Sin `conversation` trae todos los no leídos; ' +
    'con `conversation` trae los de esa conversación (o el último, si ya los leíste). Responde con link_reply solo si te piden algo; no acuses recibo.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      conversation: { type: 'string', description: 'Id de la conversación (opcional)' },
    },
  },
  isDeferred: /** @type {const} */ (false),
})

/**
 * @typedef {{ inbox: import('./link-inbox.js').Inbox | null, instanceId: () => Promise<string>, selfAddress: () => Promise<string|undefined>,
 *   registry?: () => Promise<import('../types/index.js').LinkThreadRegistry|undefined> }} ReadToolDeps
 */

/**
 * @param {Record<string, unknown>} input @param {ReadToolDeps} deps
 * @returns {Promise<{ deny: string, result?: undefined } | { result: string, deny?: undefined }>}
 */
/** @param {number|null} ms */
const hhmm = ms => new Date(ms ?? 0).toTimeString().slice(0, 5)

export async function runReadTool(input, deps) {
  const conv = input.conversation
  if (conv !== undefined && (typeof conv !== 'string' || !/^[A-Za-z0-9-]{1,80}$/.test(conv))) return { deny: 'conversation no es un id válido.' }
  if (!deps.inbox) return { deny: 'sielay-link todavía no arranca en esta sesión.' }
  const id = await deps.instanceId()
  // Before take, which already marks them read: a failing count must not lose the messages, so it only goes quiet.
  const lost = await deps.inbox.dropped(id, conv).catch(() => ({ count: 0, sinceMs: null, inConv: 0 }))
  const messages = (await deps.inbox.take(id, conv)).filter(isDelivery)
  const notice = lost.inConv === 0 ? ''
    : `${lost.inConv === 1 ? 'Un mensaje del tablero de esta conversación salió' : `${lost.inConv} mensajes del tablero de esta conversación salieron`} del buzón local sin abrirse (tope de ${BOARD_KEEP_MAX}) y no llegó nada más nuevo en ella; pídele a quien lo mandó que lo repita.`
  if (messages.length === 0) {
    if (notice) return { result: notice }
    return { result: lost.count > 0 ? `No hay mensajes sin leer. ${lost.count === 1 ? 'Un mensaje del tablero salió' : `${lost.count} mensajes del tablero salieron`} del buzón local sin abrirse por el tope de ${BOARD_KEEP_MAX} desde las ${hhmm(lost.sinceMs)}.` : 'No hay mensajes sin leer.' }
  }
  const self = await deps.selfAddress()
  const registry = await deps.registry?.()
  /** @type {Map<string, typeof messages>} */
  const byConversation = new Map()
  for (const d of messages) byConversation.set(d.conversation_id, [...(byConversation.get(d.conversation_id) ?? []), d])
  const text = [...byConversation.values()].map(ds => frameThread(ds, { self, registry })).join(READ_SEPARATOR)
  return { result: notice ? `${notice}\n\n${text}` : text }
}
