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
/** How many board messages pushed out by BOARD_KEEP_MAX `dropped` remembers, each for INBOX_TTL_MS. */
export const DROPPED_MAX = 200

/**
 * @typedef {import('./link-inbound-framing.js').Delivery} Delivery
 * @typedef {import('./link-inbound-store.js').StoreLike} StoreLike
 * @typedef {{ d: Delivery, at: number, read: boolean, board?: boolean }} Entry
 *   `board`: it came in a digest, already read, and link_read with its conversation has not given it yet
 */

/**
 * The line the session gets: «📨 mensaje de sielay-2: léelo con link_read», with
 * the person only when it is not the person of this session. Nothing of the body
 * goes in it (a peer's text never enters outside the framed card), so the line says
 * how to get it.
 * @param {Delivery} d @param {string|undefined} selfAddress
 */
export function compactLine(d, selfAddress) {
  const address = safeField(d.from?.address, /[^a-z0-9/-]+/g, true)
  const [person = '?', , session = '?'] = address.split('/').map(p => p || '?')
  return `📨 mensaje de ${who(person, session, splitAddress(selfAddress)?.person)}: léelo con link_read`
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
   * The board messages pushed out by BOARD_KEEP_MAX, one record each: `{ conv, msgAt, at }` (when it arrived, when it
   * left), for INBOX_TTL_MS and up to DROPPED_MAX. One past INBOX_TTL_MS is not counted: it went in a digest a day ago.
   * @param {string} instanceId @param {number} t
   * @returns {Promise<{ conv: string, msgAt: number, at: number }[]>}
   */
  async function droppedLog(instanceId, t) {
    const v = await store.get(`inbox.${instanceId}.boardDropped`)
    return (Array.isArray(v?.log) ? v.log : [])
      .filter(r => r && typeof r.conv === 'string' && typeof r.msgAt === 'number' && typeof r.at === 'number' && r.at >= t - INBOX_TTL_MS)
  }

  /**
   * Stores the trimmed entries, then logs the board messages that BOARD_KEEP_MAX pushed out unopened. The inbox goes
   * first: if the log write fails, the next save does not count them again.
   * @param {string} instanceId @param {Entry[]} entries
   */
  async function save(instanceId, entries) {
    const kept = trim(entries)
    const keptIds = new Set(kept.map(e => e.d.id))
    const pushed = entries.filter(e => e.board && !keptIds.has(e.d.id))
    await store.set(`inbox.${instanceId}`, kept)
    if (pushed.length === 0) return
    const t = await now()
    const log = [...await droppedLog(instanceId, t), ...pushed.map(e => ({ conv: String(e.d.conversation_id), msgAt: e.at, at: t }))]
    await store.set(`inbox.${instanceId}.boardDropped`, { log: log.slice(-DROPPED_MAX) })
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
     * The board messages BOARD_KEEP_MAX pushed out of this session's inbox in the last INBOX_TTL_MS: how many and since
     * when, and for `conv` how many were lost with nothing newer in that conversation kept (those must be repeated).
     * A conversation is told once, then forgotten.
     * @param {string} instanceId @param {string} [conv]
     * @returns {Promise<{ count: number, sinceMs: number|null, inConv: number }>}
     */
    dropped(instanceId, conv) {
      return serial(async () => {
        const t = await now()
        let count = 0
        let sinceMs = null
        let inConv = 0
        for (const id of new Set([instanceId, ...written])) {
          const log = await droppedLog(id, t)
          if (log.length === 0) continue
          count += log.length
          sinceMs = Math.min(sinceMs ?? Infinity, ...log.map(r => r.at))
          if (conv === undefined) continue
          const mine = log.filter(r => r.conv === conv)
          if (mine.length === 0) continue
          const newest = Math.max(-Infinity, ...(await load(id)).filter(e => e.d.conversation_id === conv).map(e => e.at))
          inConv += mine.filter(r => r.msgAt > newest).length
          await store.set(`inbox.${id}.boardDropped`, { log: log.filter(r => r.conv !== conv) })
        }
        return { count, sinceMs, inConv }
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
