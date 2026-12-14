// link_close: this session closes itself without giving up its name. The row
// stays listed and addressable; a message to it is refused with 409
// peer_closed naming the successor, so the work goes there instead of
// waiting for a session that will not take it. Closing again replaces the
// successor. Pure (no `$`).

import { ADDRESS } from './link-tool-address.js'

export const CLOSE_TOOL_SPEC = Object.freeze({
  name: 'link_close',
  description:
    'Cierra esta sesión en sielay-link sin soltar su nombre: sigue en link_peers como cerrada y a quien le escriba el hub le ' +
    'contesta que está cerrada y a quién pasarle el trabajo (successor). Úsala al terminar el encargo de esta terminal. ' +
    'Cerrar otra vez cambia el sucesor.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      successor: { type: 'string', description: 'Dirección persona/máquina/sesión que recibe el trabajo de esta sesión (opcional)' },
    },
  },
  isDeferred: /** @type {const} */ (false),
})

/**
 * @typedef {{
 *   closeSession?: (body: object) => Promise<any>,
 *   session: () => Promise<Record<string, unknown>>,
 *   toAddress: (raw: unknown) => string,
 * }} CloseDeps
 */

/**
 * The body for POST /sessions/self/close, or the reason it is refused before the hub.
 * @param {Record<string, unknown>} input
 * @param {Pick<CloseDeps, 'session' | 'toAddress'>} deps
 * @returns {Promise<{ body: Record<string, unknown>, error?: undefined } | { error: string, body?: undefined }>}
 */
export async function closeBody(input, deps) {
  /** @type {Record<string, unknown>} */
  const body = { session: await deps.session() }
  if (input.successor === undefined || input.successor === '') return { body }
  if (typeof input.successor !== 'string') return { error: 'successor debe ser texto.' }
  const successor = deps.toAddress(input.successor)
  if (!ADDRESS.test(successor)) return { error: 'successor debe ser persona/máquina/sesión (mira link_peers).' }
  body.successor = successor
  return { body }
}

/**
 * What the model reads once the hub closed the session.
 * @param {{ closed_at?: unknown, successor?: unknown }} answer
 * @returns {string}
 */
export function closedAnswer(answer) {
  const successor = typeof answer?.successor === 'string' && ADDRESS.test(answer.successor) ? answer.successor : null
  return successor
    ? `Sesión cerrada en sielay-link. Quien te escriba recibe: pásalo a ${successor}.`
    : 'Sesión cerrada en sielay-link, sin sucesor: quien te escriba recibe que preguntes a su dueño.'
}

/** An old hub has no close route yet: say so instead of a bare 404. */
export const CLOSE_NOT_DEPLOYED = 'El hub todavía no permite cerrar sesiones (falta desplegar esa versión del hub). No reintentes.'

/**
 * Validates, asks the hub and words the answer. Any refusal but the 404 of an
 * old hub is thrown for the caller to describe like every other hub error.
 * @param {Record<string, unknown>} input
 * @param {CloseDeps} deps
 * @returns {Promise<{ result: string } | { deny: string }>}
 */
export async function runCloseTool(input, deps) {
  if (!deps.closeSession) return { deny: 'Este cliente no sabe cerrar sesiones.' }
  const c = await closeBody(input, deps)
  if (c.error !== undefined) return { deny: c.error }
  try {
    return { result: closedAnswer(await deps.closeSession(c.body)) }
  } catch (err) {
    if (/** @type {{ status?: number }} */ (err ?? {}).status === 404) return { deny: CLOSE_NOT_DEPLOYED }
    throw err
  }
}
