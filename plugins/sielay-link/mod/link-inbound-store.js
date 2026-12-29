// What the inbound handler keeps in `$.store` (machine-wide, survives reloads
// and restarts), keyed by instance_id (the session id):
// - `seen.<instance_id>`: [id, outcome] of the last SEEN_MAX deliveries, the
//   dedupe that keeps a redelivered message from running twice;
// - `accepted.<instance_id>`: accepted messages whose delivery has not landed
//   yet, retried on every poll;
// - `held.<instance_id>`: quiet messages waiting for the next turn, oldest
//   first, already acked to the hub (its lease allows too few retries to wait on);
//   `quiet: true` marks one acked `quiet_held`, whose release is acked again.
// No token is ever stored here. Pure (the store is injected).

export const SEEN_MAX = 500

/**
 * @typedef {import('./link-inbound-framing.js').Delivery} Delivery
 * @typedef {{ delivery: Delivery, at: number, quiet?: boolean }} HeldMessage
 * @typedef {'injected'|'shown'|'quiet_held'} Outcome
 * @typedef {{ get: (key: string) => Promise<unknown>, set: (key: string, value: unknown) => Promise<void> }} StoreLike
 */

/** @param {StoreLike} store */
export function createInboundStore(store) {
  /** @param {string} instanceId @returns {Promise<Array<[string, Outcome]>>} */
  async function readSeen(instanceId) {
    const v = await store.get(`seen.${instanceId}`)
    return Array.isArray(v) ? v.filter(e => Array.isArray(e) && typeof e[0] === 'string') : []
  }

  /** A turn start releasing held messages writes marks while a poll does: one at a time, so neither loses the other's. */
  /** @type {Promise<unknown>} */
  let marking = Promise.resolve()

  /** @param {string} instanceId @param {string} id @param {Outcome} outcome */
  function remember(instanceId, id, outcome) {
    const run = marking.then(async () => {
      const seen = (await readSeen(instanceId)).filter(([sid]) => sid !== id)
      seen.push([id, outcome])
      await store.set(`seen.${instanceId}`, seen.slice(-SEEN_MAX))
    })
    marking = run.catch(() => {})
    return run
  }

  /**
   * A dead instance's dedupe joins the live one's (link-instance-identity.js
   * adoptOrphans): a message it injected but never acked comes back from the
   * hub to the live instance, which must answer with the first outcome instead
   * of injecting it again. The live entries win on a shared id; the old key empties.
   * @param {string} fromId @param {string} toId
   */
  async function adoptSeen(fromId, toId) {
    if (fromId === toId) return
    const live = await readSeen(toId)
    const have = new Set(live.map(([id]) => id))
    const moved = (await readSeen(fromId)).filter(([id]) => !have.has(id))
    if (moved.length > 0) await store.set(`seen.${toId}`, [...moved, ...live].slice(-SEEN_MAX))
    await store.set(`seen.${fromId}`, [])
  }

  /** @param {string} instanceId @returns {Promise<Record<string, Delivery>>} */
  async function readPending(instanceId) {
    const v = await store.get(`accepted.${instanceId}`)
    return v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, Delivery>} */ (v) : {}
  }

  /**
   * A dead instance's accepted-but-undelivered messages join the live one's,
   * which retries them on its next poll; the live entry wins on a shared id and
   * the old key empties.
   * @param {string} fromId @param {string} toId
   */
  async function adoptPending(fromId, toId) {
    if (fromId === toId) return
    const moved = await readPending(fromId)
    if (Object.keys(moved).length > 0) await store.set(`accepted.${toId}`, { ...moved, ...(await readPending(toId)) })
    await store.set(`accepted.${fromId}`, {})
  }

  /** @param {string} instanceId @param {(p: Record<string, Delivery>) => void} change */
  async function updatePending(instanceId, change) {
    const pending = await readPending(instanceId)
    change(pending)
    await store.set(`accepted.${instanceId}`, pending)
  }

  /** @param {string} instanceId @returns {Promise<HeldMessage[]>} */
  async function readHeld(instanceId) {
    const v = await store.get(`held.${instanceId}`)
    return Array.isArray(v) ? v : []
  }

  /** @param {string} instanceId @param {HeldMessage[]} held */
  async function writeHeld(instanceId, held) {
    await store.set(`held.${instanceId}`, held)
  }

  return { readSeen, remember, adoptSeen, adoptPending, readPending, updatePending, readHeld, writeHeld }
}
