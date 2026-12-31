// One write for what goes in at the same moment. A poll can bring several
// messages, and a turn start or a message that wakes the session releases
// what was waiting; each of them used to be its own write, and a write can
// open a turn. Here they are planned into as few writes as fit, each message
// in its own frame and whole (the bodies stay behind «│ », so no body can pass
// for the start of another message), in arrival order.
//
// Nothing that wakes waits for room: a message that has to go in now that does
// not fit goes in another write right then. Only what could wait (a held one)
// is left out, and it stays held: the next turn start or flush brings it again.

/** At most this many messages in one write. */
export const BATCH_MAX = 30
/** And at most this many bytes of text in one write. */
export const BATCH_MAX_BYTES = 24 * 1024

const bytesOf = (/** @type {string} */ s) => new TextEncoder().encode(s).length

/**
 * @typedef {{ bytes: number, now: boolean }} PlanPart `now`: it has to go in at this
 *   moment (it arrived now); a held one (`now: false`) may be left for later
 */

/**
 * Which parts go in which write, and which held ones are left for later. The first
 * write takes every part that has to go now (as many as fit), then the held ones,
 * oldest first, while they fit; the parts that have to go now and did not fit fill
 * more writes. An empty write always takes its first candidate, however large, so
 * nothing is stuck. Each write lists its parts in their original order.
 * @param {PlanPart[]} parts in arrival order
 * @param {{ max?: number, maxBytes?: number }} [cap]
 * @returns {{ writes: number[][], left: number[] }} indices into `parts`
 */
export function planWrites(parts, { max = BATCH_MAX, maxBytes = BATCH_MAX_BYTES } = {}) {
  /** @type {number[][]} */
  const writes = []
  let write = /** @type {number[]} */ ([])
  let bytes = 0
  const fits = (/** @type {number} */ i) => write.length === 0 || (write.length < max && bytes + parts[i].bytes <= maxBytes)
  const put = (/** @type {number} */ i) => { write.push(i); bytes += parts[i].bytes }
  const now = parts.map((p, i) => (p.now ? i : -1)).filter(i => i >= 0)
  const held = parts.map((p, i) => (p.now ? -1 : i)).filter(i => i >= 0)
  let k = 0
  while (k < now.length && fits(now[k])) put(now[k++])
  /** @type {number[]} */
  const left = []
  for (const i of held) {
    if (left.length === 0 && fits(i)) put(i)
    else left.push(i) // oldest first: once one is left, the newer ones wait behind it
  }
  writes.push(write.sort((a, b) => a - b))
  while (k < now.length) {
    write = []
    bytes = 0
    while (k < now.length && fits(now[k])) put(now[k++])
    writes.push(write)
  }
  return { writes: writes.filter(w => w.length > 0), left }
}

/**
 * The text of one write. A single message goes in as it always did; several go
 * after one line that counts them. The compact lines («📨 mensaje de …») go one
 * per line; whole cards are separated by a blank line, and each card's body is
 * already behind «│ », so a body cannot start a card of its own.
 * @param {string[]} texts @param {boolean} compact
 * @returns {string}
 */
export function joinParts(texts, compact) {
  if (texts.length === 1) return texts[0]
  if (compact) return texts.join('\n')
  return [batchLead(texts.length), ...texts].join('\n\n')
}

/** The line that opens a write of several cards. @param {number} n */
export const batchLead = n => `— ${n} mensajes de link juntos, en orden de llegada; cada uno con su encabezado y su conv:`

/**
 * The lead line of a batch, maybe after a line or two the engine puts before it.
 * The screen reads it to draw one row per card (link-render-text.js parseInboundBatch).
 */
export const BATCH_LEAD = /^(?:[^\n]*\n){0,2}?[ \t]*— (\d+) mensajes de link juntos, en orden de llegada; cada uno con su encabezado y su conv:[ \t]*(?:\n|$)/

/** @param {string[]} texts @returns {number[]} */
export const sizes = texts => texts.map(bytesOf)
