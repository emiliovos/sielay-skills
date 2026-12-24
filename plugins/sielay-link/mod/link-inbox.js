// Compact mode (the default): a peer's message enters the session as one line
// that names only the sender, and its full text waits here until the model
// reads it with link_read. The app shows that tool call folded, so the body
// is seen only when someone opens it. SIELAY_LINK_FULL=1 brings back the
// whole card in the conversation.
//
// Kept in `$.store` (machine-wide, survives reloads), keyed by instance_id:
// `inbox.<instance_id>` holds the last INBOX_MAX messages for INBOX_TTL_MS.
// Pure (the store and the clock are injected).

import { safeField } from './link-inbound-framing.js'
import { splitAddress } from './link-render-text.js'
import { who } from './link-render-compact.js'

export const INBOX_MAX = 50
/** Board messages kept apart from INBOX_MAX: a digest names each one's conversation, so a burst must not push them out. */
export const BOARD_KEEP_MAX = 200
export const INBOX_TTL_MS = 24 * 60 * 60 * 1000
/** How many conversations of board messages that left unopened `dropped` remembers. */
export const DROPPED_CONVS_MAX = 200

/**
 * @typedef {import('./link-inbound-framing.js').Delivery} Delivery
 * @typedef {import('./link-inbound-store.js').StoreLike} StoreLike
 * @typedef {{ d: Delivery, at: number, read: boolean, board?: boolean }} Entry
 *   `board`: it came in a digest, already read, and link_read with its conversation has not given it yet
 */

/**
 * The line the session gets: «📨 mensaje de sielay-2», with the person only
 * when it is not the person of this session. Nothing of the body goes in it.
 * @param {Delivery} d @param {string|undefined} selfAddress
 */
export function compactLine(d, selfAddress) {
  const address = safeField(d.from?.address, /[^a-z0-9/-]+/g, true)
  const [person = '?', , session = '?'] = address.split('/').map(p => p || '?')
  return `📨 mensaje de ${who(person, session, splitAddress(selfAddress)?.person)}`
}

/**
 * The board messages nobody opened yet count apart, up to BOARD_KEEP_MAX (the oldest go
 * first). The rest: over INBOX_MAX the oldest already read go first; an unread one is
 * dropped only when every kept message is unread.
 * @param {Entry[]} entries @returns {Entry[]}
 */
function trim(entries) {
  const board = entries.filter(e => e.board)
  const keepBoard = new Set(board.slice(-BOARD_KEEP_MAX))
  const rest = entries.filter(e => !e.board)
  let extra = rest.length - INBOX_MAX
  const drop = new Set(board.filter(e => !keepBoard.has(e)))
  for (const e of rest) if (extra > 0 && e.read) { drop.add(e); extra-- }
  const restKept = rest.filter(e => !drop.has(e)).slice(-INBOX_MAX)
  const keep = new Set([...restKept, ...keepBoard])
  return entries.filter(e => keep.has(e))
}

/**
 * One inbox per plugin process, so per session. Every add and take runs one
 * after another: link_read and an accept from the strip run outside the poll,
 * and two read-modify-writes of the same key at once would lose a message the
 * hub already has as injected.
 * @param {StoreLike} store @param {() => number | Promise<number>} now the engine's clock is async
 */
export function createInbox(store, now) {
  /** The instance ids this session stored under: a /link name changes the id, and what came before must still be read. */
  const written = new Set()
  let queue = Promise.resolve()
  /** @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
  function serial(fn) {
    const run = queue.then(fn)
    queue = run.then(() => {}, () => {})
    return run
  }

  /** @param {string} instanceId @returns {Promise<Entry[]>} */
  async function load(instanceId) {
    const v = await store.get(`inbox.${instanceId}`)
    const cutoff = (await now()) - INBOX_TTL_MS
    return Array.isArray(v) ? v.filter(e => e && typeof e.at === 'number' && e.at >= cutoff && e.d && typeof e.d.id === 'string') : []
  }

  /**
   * Stores the trimmed entries and counts the board messages that leave without being opened: over BOARD_KEEP_MAX
   * or past INBOX_TTL_MS (load already dropped those). They go to `inbox.<id>.boardDropped` so link_read can say so.
   * @param {string} instanceId @param {Entry[]} entries
   */
  async function save(instanceId, entries) {
    const kept = trim(entries)
    const raw = await store.get(`inbox.${instanceId}`)
    const keptIds = new Set(kept.map(e => e.d.id))
    const given = new Set(entries.filter(e => !e.board).map(e => e.d.id))
    const lost = (Array.isArray(raw) ? raw : []).concat(entries)
      .filter(e => e && e.board && e.d && typeof e.d.id === 'string' && !keptIds.has(e.d.id) && !given.has(e.d.id))
    const lostById = new Map(lost.map(e => [e.d.id, e]))
    if (lostById.size > 0) {
      const prev = await store.get(`inbox.${instanceId}.boardDropped`)
      const count = (typeof prev?.count === 'number' ? prev.count : 0) + lostById.size
      const convs = [...(Array.isArray(prev?.convs) ? prev.convs : []), ...[...lostById.values()].map(e => e.d.conversation_id)]
      await store.set(`inbox.${instanceId}.boardDropped`, { count, convs: [...new Set(convs)].slice(-DROPPED_CONVS_MAX) })
    }
    await store.set(`inbox.${instanceId}`, kept)
  }

  return {
    /**
     * `read` stores it as already read: a board message, whose line the session
     * got in a digest, must not push out an unread one nor come back in a
     * link_read without a conversation; with its conversation it comes whole.
     * @param {string} instanceId @param {Delivery} d @param {{ read?: boolean }} [opts]
     */
    add(instanceId, d, { read = false } = {}) {
      return serial(async () => {
        written.add(instanceId)
        const entries = (await load(instanceId)).filter(e => e.d.id !== d.id)
        entries.push(read ? { d, at: await now(), read, board: true } : { d, at: await now(), read })
        await save(instanceId, entries)
      })
    },

    /**
     * Moves the unread messages of a dead instance's inbox to the live one
     * (link-instance-identity.js adoptOrphans), through the same queue as add
     * and take. Skips ids the live inbox has, keeps `at`, and empties the old key.
     * @param {string} fromId @param {string} toId @returns {Promise<number>} how many unread were added
     */
    adopt(fromId, toId) {
      return serial(async () => {
        if (fromId === toId) return 0
        const entries = await load(toId)
        const have = new Set(entries.map(e => e.d.id))
        const moved = (await load(fromId)).filter(e => !e.read && !have.has(e.d.id))
        if (moved.length > 0) {
          written.add(toId)
          await save(toId, [...entries, ...moved].sort((x, y) => x.at - y.at))
        }
        await store.set(`inbox.${fromId}`, [])
        return moved.length
      })
    },

    /**
     * How many unread messages `take(instanceId)` would give.
     * @param {string} instanceId @returns {Promise<number>}
     */
    unreadCount(instanceId) {
      return serial(async () => {
        let n = 0
        for (const id of new Set([instanceId, ...written])) n += (await load(id)).filter(e => !e.read).length
        return n
      })
    },

    /**
     * How many board messages left this session's inbox unopened, and whether one of them was of `conv`; a
     * conversation is told once, then forgotten. It first stores each inbox again, so the expired ones count.
     * @param {string} instanceId @param {string} [conv] @returns {Promise<{ count: number, inConv: boolean }>}
     */
    dropped(instanceId, conv) {
      return serial(async () => {
        let count = 0
        let inConv = false
        for (const id of new Set([instanceId, ...written])) {
          await save(id, await load(id))
          const v = await store.get(`inbox.${id}.boardDropped`)
          if (!v) continue
          count += typeof v.count === 'number' ? v.count : 0
          if (conv !== undefined && Array.isArray(v.convs) && v.convs.includes(conv)) {
            inConv = true
            await store.set(`inbox.${id}.boardDropped`, { ...v, convs: v.convs.filter(c => c !== conv) })
          }
        }
        return { count, inConv }
      })
    },

    /**
     * The unread messages (of one conversation, or all; with a conversation, also
     * its board messages not given yet), marked read, from the
     * current instance id and every earlier one of this session. A
     * conversation with nothing unread gives its last message again.
     * @param {string} instanceId @param {string} [conv]
     * @returns {Promise<Delivery[]>}
     */
    take(instanceId, conv) {
      return serial(async () => {
        const boxes = []
        for (const id of new Set([instanceId, ...written])) boxes.push({ id, entries: await load(id) })
        const mine = boxes
          .flatMap(b => b.entries.map(e => ({ b, e })))
          .filter(({ e }) => conv === undefined || e.d.conversation_id === conv)
          .sort((x, y) => x.e.at - y.e.at)
        let picked = mine.filter(({ e }) => !e.read || (conv !== undefined && e.board))
        if (picked.length === 0 && conv !== undefined && mine.length > 0) picked = [mine[mine.length - 1]]
        for (const { e } of picked) { e.read = true; delete e.board }
        for (const b of new Set(picked.map(p => p.b))) await save(b.id, b.entries)
        return picked.map(({ e }) => e.d)
      })
    },
  }
}

/** @typedef {ReturnType<typeof createInbox>} Inbox */
