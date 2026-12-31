// What a held send tells the sender: why the hub held it and who can release it, where.
// The hub sends `held: { reason, release_by, owner, where }` with gate 'held'. Each field is read
// only from a known list (or a username shape), so an odd value says less instead of saying
// something false. With `release_by: 'none'` the receiving machine is gone: nobody can release it,
// an admin can only discard it, and it has to be sent again. An older hub (no `held`) or a value
// this list does not know gets the fallback, which says both cases without claiming either.

const REASONS = {
  pair_off: 'el par no corre solo',
  pair_implicit: 'no hay un par encendido entre los dos equipos',
  mode_missing: 'tu sesión no reportó su modo',
  mode_not_auto: 'tu sesión no está en un modo que corra solo',
  mode_stale: 'el modo de tu sesión no se ha leído hace rato',
}
const PLACES = new Set(['/conexiones', '/admin/link#box-link-held'])
const USERNAME = /^[a-z0-9][a-z0-9._-]{0,39}$/i

export const HELD_FALLBACK = 'lo libera el dueño del equipo que lo recibe; si ese equipo ya no está activo, nadie puede liberarlo: un admin solo puede descartarlo y hay que mandarlo de nuevo'

/** `https://hub` + a known place, nothing for anything else. @param {unknown} where @param {string|undefined} origin */
function placeOf(where, origin) {
  if (typeof where !== 'string' || !PLACES.has(where)) return ''
  return typeof origin === 'string' && /^https?:\/\/[^/\s]+$/.test(origin) ? ` en ${origin}${where}` : ` en ${where}`
}

/**
 * The tail of the «Retenido para …» line.
 * @param {unknown} held the hub's `held` object, if any
 * @param {string} [origin] the hub's origin, to make `where` a link
 * @returns {string}
 */
export function heldTail(held, origin) {
  const h = held && typeof held === 'object' && !Array.isArray(held) ? /** @type {Record<string, unknown>} */ (held) : null
  const reason = h && typeof h.reason === 'string' && Object.hasOwn(REASONS, h.reason) ? ` · ${REASONS[/** @type {keyof typeof REASONS} */ (h.reason)]}` : ''
  if (h?.release_by === 'receiver_owner') {
    const owner = typeof h.owner === 'string' && USERNAME.test(h.owner) ? h.owner : 'el dueño del equipo que lo recibe'
    return `${reason} · lo libera ${owner}${placeOf(h.where, origin)}`
  }
  if (h?.release_by === 'none') return `${reason} · el equipo que lo recibe ya no está activo: nadie puede liberarlo; un admin solo puede descartarlo${placeOf(h.where, origin)}; hay que mandarlo de nuevo`
  return `${reason} · ${HELD_FALLBACK}`
}
