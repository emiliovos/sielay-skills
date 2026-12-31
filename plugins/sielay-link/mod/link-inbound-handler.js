// Inbound handling: what happens to each delivery a poll brings, and to the
// person's Accept/Reject in the strip. No `$`: the hub client, the adapter,
// the store and the mode reader are injected.
//
// - Dedupe by message id in the store, keyed by instance_id, BEFORE
//   injecting: a redelivered id is re-acked with its first outcome and never
//   injected twice.
// - The run gate reads the mode at the moment of injecting.
// - A delivery that does not run goes to the strip (ack `shown`); only Accept
//   runs it: `/decide accepted`, inject, ack `injected`.
// - One waiting in the strip that the hub sends again as accepted (the person
//   accepted it outside this terminal) runs here once and leaves the strip.
// - An accepted message whose delivery failed is kept in the store (key
//   `accepted.<instance_id>`) and retried on every poll until it lands, so a
//   reload of the mod (or --resume, same session id) cannot lose it.
// - A quiet message (link-quiet-hold.js) reaching an idle session is acked and
//   kept in the store; it goes in at the session's next turn, ahead of a message
//   that wakes it, or once the oldest waited long enough. It goes through the
//   adapter like any other, never as hook context: that channel would present a
//   peer's words with more authority than the harness's own frame gives them.
// - A hub that lists `quiet_held` in a poll's `ack_outcomes` hears that a held
//   message is waiting, and `injected` once it goes in (`takeReleased`). Any
//   other hub refuses a whole poll with an unknown outcome: it gets `injected`
//   when the message is held, and nothing on release.
// - The strip keeps arrival order: a newer message never takes the place of
//   the one on screen.
// - What goes in at the same moment goes in together (link-batch.js): the
//   messages of one poll that run, and the held ones released with them or at a
//   turn start, in as few writes as fit. Nothing waits for that: one that has to
//   go in now and does not fit gets its own write right then.

import { frameHubNotice, hubNoticeLine, isHubNotice, isQuietNotice } from './link-hub-notice-framing.js'
import { frameInbound, isDelivery } from './link-inbound-framing.js'
import { shouldInject, onStripAccept, onStripReject } from './link-run-gate.js'
import { createInboundStore } from './link-inbound-store.js'
import { compactLine } from './link-inbox.js'
import { createHeldQueue, isQuiet } from './link-quiet-hold.js'
import { boardDigest, isBoard } from './link-board.js'
import { seqOf } from './link-threads.js'
import { joinParts, planWrites, sizes } from './link-batch.js'

/** The hub lists at most this many strip items, the newest ones. */
const HUB_STRIP_MAX = 50

/** Why the hub refused a decision, for the person who pressed the key. @param {unknown} err @param {string} what */
const refusal = (err, what) => /** @type {{ code?: unknown } | null} */ (err)?.code === 'strip_expired'
  ? 'este encargo venció: pasó 24 h en la franja sin que nadie lo decidiera y ya no va a correr. El hub se encarga de avisarle a quien lo mandó.'
  : `${what}: ${err instanceof Error ? err.message : String(err)}`

/**
 * @typedef {import('./link-inbound-framing.js').Delivery} Delivery
 * @typedef {{ id: string, outcome: import('./link-inbound-store.js').Outcome }} Ack
 * @typedef {import('./link-inbound-store.js').StoreLike} StoreLike
 */

/**
 * @param {{
 *   store: StoreLike,
 *   adapter: { inject: (text: string) => Promise<unknown> },
 *   readMode: () => Promise<{ mode: string, fresh: boolean, source?: string }>,
 *   onStrip: (items: Delivery[]) => Promise<void>,
 *   onConversation?: (d: Delivery) => Promise<void>,
 *   onInbound?: (d: Delivery, opts: { last: boolean }) => Promise<unknown>,
 *   inbox?: import('./link-inbox.js').Inbox,
 *   compact?: () => Promise<boolean>,
 *   log?: (msg: string) => void,
 *   show?: (line: string) => unknown,
 *   quietRule?: () => Promise<import('./link-quiet-hold.js').QuietRule | null>,
 *   isBusy?: () => boolean,
 *   now?: () => number | Promise<number>,
 * }} deps
 */
export function createInboundHandler({ store, adapter, readMode, onStrip, onConversation, onInbound, inbox, compact = async () => false, log = () => {}, show, quietRule = async () => null, isBusy = () => false, now = () => Date.now() }) {
  /** Strip items this client showed and the hub may not list yet, by id. */
  /** @type {Map<string, Delivery>} */
  const shownLocally = new Map()
  /** @type {Delivery[]} */
  let serverStrip = []
  /** Ids the hub has listed in its strip: only those can later be missing from it. */
  /** @type {Set<string>} */
  const listed = new Set()
  /** Ids whose Accept is on its way to the hub and is not in the store yet. */
  /** @type {Set<string>} */
  const accepting = new Set()
  /** Ids decided at this terminal, hidden even while a stale poll still lists them. */
  const decided = new Set()
  /** Ids written into this session, kept apart from the stored dedupe: a concurrent write there can lose the mark. */
  const ran = new Set()
  /** First time each strip id was seen, for a stable arrival order. */
  /** @type {Map<string, number>} */
  const arrival = new Map()
  let arrivals = 0

  const { readSeen, remember, adoptSeen, adoptPending, readPending, updatePending, readHeld, writeHeld } = createInboundStore(store)

  /** The instance of the last poll: a turn starting has no other way to know it. */
  /** @type {string|undefined} */
  let lastInstance
  function currentStrip() {
    /** @type {Map<string, Delivery>} */
    const all = new Map()
    for (const d of [...serverStrip, ...shownLocally.values()]) {
      if (decided.has(d.id)) continue
      if (!arrival.has(d.id)) arrival.set(d.id, (arrivals += 1))
      all.set(d.id, d)
    }
    return [...all.values()].sort((a, b) => (arrival.get(a.id) ?? 0) - (arrival.get(b.id) ?? 0))
  }

  /** This session's own address, from the last poll answer: the header names its machine «esta máquina». */
  /** @type {string|undefined} */
  let selfAddress

  async function publish() {
    await onStrip(currentStrip())
  }

  /**
   * The whole card, or in compact mode the sender's line with the card kept for link_read.
   * The thread registry hears of the message first (`onInbound`), here and not in
   * onConversation: this runs once per message, after the dedupe. `last` is false for
   * a card that is not the highest turn of its conversation in the same poll.
   * @param {Delivery} d @param {string} instanceId @param {{ last?: boolean }} [opts]
   */
  async function inject(d, instanceId, opts = {}) {
    try {
      await onInbound?.(d, { last: opts.last !== false })
    } catch (err) {
      log(`thread registry skipped ${d.id}: ${err instanceof Error ? err.message : String(err)}`)
    }
    if (inbox && (await compact())) {
      await inbox.add(instanceId, d)
      await adapter.inject(compactLine(d, selfAddress))
      ran.add(d.id)
      return
    }
    await adapter.inject(frameInbound(d, { self: selfAddress }))
    ran.add(d.id)
  }

  /**
   * An Accept pressed at this terminal is on its way, waits to be retried or already ran.
   * The order of the three reads matters: accept() goes from `accepting` to the pending
   * store to the dedupe, so reading them in that same order cannot miss it in between.
   * @param {string} instanceId @param {string} id
   */
  async function acceptedHere(instanceId, id) {
    if (accepting.has(id)) return true
    if ((await readPending(instanceId))[id]) return true
    return new Map(await readSeen(instanceId)).get(id) === 'injected'
  }

  /**
   * The board mode: every message is registered and kept for link_read, and the session
   * gets one digest. Without an inbox nothing could read them later, so they go in whole.
   * @param {Delivery[]} ds @param {string} instanceId
   */
  async function digest(ds, instanceId) {
    if (!inbox) {
      for (const d of ds) await adapter.inject(frameInbound(d, { self: selfAddress }))
      return
    }
    for (const d of ds) {
      try {
        await onInbound?.(d, { last: true })
      } catch (err) {
        log(`thread registry skipped ${d.id}: ${err instanceof Error ? err.message : String(err)}`)
      }
      await inbox.add(instanceId, d, { read: true })
    }
    await adapter.inject(boardDigest(ds, selfAddress))
  }

  /**
   * @typedef {{ d: Delivery, last: boolean, after: () => Promise<void> }} NowPart one that runs at this
   *   moment; `after` records it (dedupe, ack) once its write went in
   */

  /**
   * The held messages that may run and the ones that arrived now, in as few writes as fit
   * (link-batch.js planWrites). A failed write stops there: the held ones not written stay
   * held, the ones that arrived now get no ack and the hub's lease brings them again.
   * @param {Delivery[]} heldDs @param {string} instanceId
   * @param {(ids: Set<string>) => Promise<void>} [wrote] told right after the write that took held ones
   * @param {NowPart[]} [arrived]
   * @returns {Promise<Set<string>>} the held ids that went in
   */
  async function together(heldDs, instanceId, wrote, arrived = []) {
    const parts = [...heldDs.map(d => ({ d, last: true, now: false })), ...arrived.map(p => ({ ...p, now: true }))]
    /** @type {Set<string>} */
    const went = new Set()
    if (parts.length === 0) return went
    const isCompact = Boolean(inbox) && (await compact())
    const texts = parts.map(p => (isCompact ? compactLine(p.d, selfAddress) : frameInbound(p.d, { self: selfAddress })))
    const bytes = sizes(texts)
    const { writes } = planWrites(parts.map((p, i) => ({ bytes: bytes[i], now: p.now })))
    for (const w of writes) {
      try {
        for (const i of w) {
          try {
            await onInbound?.(parts[i].d, { last: parts[i].last })
          } catch (err) {
            log(`thread registry skipped ${parts[i].d.id}: ${err instanceof Error ? err.message : String(err)}`)
          }
          if (isCompact) await inbox?.add(instanceId, parts[i].d)
        }
        await adapter.inject(joinParts(w.map(i => texts[i]), isCompact))
      } catch (err) {
        log(`${w.length} message(s) not injected yet: ${err instanceof Error ? err.message : String(err)}`)
        break
      }
      for (const i of w) {
        const p = parts[i]
        ran.add(p.d.id)
        if (!('after' in p)) continue
        try {
          await /** @type {NowPart} */ (p).after()
        } catch (err) {
          log(`delivery ${p.d.id} went in but was not recorded: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      const heldHere = new Set(w.filter(i => !('after' in parts[i])).map(i => parts[i].d.id))
      for (const id of heldHere) went.add(id)
      if (heldHere.size === 0) continue
      try {
        await wrote?.(heldHere)
      } catch (err) {
        // They stay held and may come again; what has to go now still goes.
        log(`${heldHere.size} held message(s) went in but were not taken off the queue: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    return went
  }

  /** `injected` acks of released messages the hub knows as `quiet_held`, until the poll loop takes them. */
  /** @type {Ack[]} */
  let released = []
  /** @param {import('./link-inbound-store.js').HeldMessage} h @param {string} instanceId */
  async function onReleased({ delivery, quiet }, instanceId) {
    if (!quiet) return
    released.push({ id: delivery.id, outcome: 'injected' })
    await remember(instanceId, delivery.id, 'injected')
  }

  const held = createHeldQueue({ readHeld, writeHeld, quietRule, isBusy, now, log, inject, deliverAll: together, digest, onReleased, mayRun: async delivery => shouldInject({ delivery, mode: await readMode() }) })

  return {
    currentStrip,

    /** The release acks not taken yet; each is handed out once. @returns {Ack[]} */
    takeReleased() {
      const acks = released
      released = []
      return acks
    },

    /** A dead instance's held messages join this one's (link-instance-identity.js adoptOrphans). @param {string} fromId @param {string} toId */
    adoptHeld: (fromId, toId) => held.adopt(fromId, toId),

    /** A dead instance's dedupe joins this one's, so its unacked injections are not injected again. @param {string} fromId @param {string} toId */
    adoptSeen: (fromId, toId) => adoptSeen(fromId, toId),

    /** A dead instance's accepted-but-undelivered messages are retried by this one. @param {string} fromId @param {string} toId */
    adoptPending: (fromId, toId) => adoptPending(fromId, toId),

    /** The session's main turn started: what was held goes in with it. */
    async onTurnStart() {
      if (lastInstance !== undefined) await held.flush(lastInstance)
    },

    /**
     * Handles one poll answer; returns the acks to send with the next poll.
     * @param {string} instanceId
     * @param {{ messages?: unknown[], strip?: unknown[], notices?: unknown[], session?: { address?: unknown }, ack_outcomes?: unknown }} data
     * @returns {Promise<Ack[]>}
     */
    async handlePoll(instanceId, data) {
      /** @type {Ack[]} */
      const acks = []
      if (typeof data.session?.address === 'string') selfAddress = data.session.address
      lastInstance = instanceId
      const quietAck = Array.isArray(data.ack_outcomes) && data.ack_outcomes.includes('quiet_held')
      await held.flushIfDue(instanceId)
      for (const [id, d] of Object.entries(await readPending(instanceId))) {
        try {
          await inject(d, instanceId)
        } catch (err) {
          log(`accepted ${id} still not delivered: ${err instanceof Error ? err.message : String(err)}`)
          continue
        }
        await remember(instanceId, id, 'injected')
        await updatePending(instanceId, p => void delete p[id])
        acks.push({ id, outcome: 'injected' })
      }
      const seen = new Map(await readSeen(instanceId))
      const batch = (Array.isArray(data.messages) ? data.messages : []).filter(isDelivery)
      /** @type {Map<string, number>} */
      const top = new Map()
      for (const d of batch) top.set(d.conversation_id, Math.max(top.get(d.conversation_id) ?? 0, seqOf(d) ?? 0))
      /** @type {NowPart[]} */
      const goingIn = []
      for (const d of batch) {
        // A second copy in the same poll: the first one's write acks it.
        if (goingIn.some(p => p.d.id === d.id)) continue
        if (onConversation) await onConversation(d)
        const prior = seen.get(d.id)
        if (prior === 'shown' && d.run === 1 && d.gate === 'accepted') {
          // No ack while this terminal's own Accept has it: that path acks it, and the hub ignores `shown` here.
          if (await acceptedHere(instanceId, d.id)) continue
          const after = async () => {
            seen.set(d.id, 'injected')
            await remember(instanceId, d.id, 'injected')
            decided.add(d.id)
            shownLocally.delete(d.id)
            acks.push({ id: d.id, outcome: 'injected' })
          }
          // Already ran here and only its stored mark was lost: ack it again, without running it.
          if (ran.has(d.id)) await after()
          else goingIn.push({ d, last: (seqOf(d) ?? 0) >= (top.get(d.conversation_id) ?? 0), after })
          continue
        }
        if (prior) {
          acks.push({ id: d.id, outcome: prior })
          continue
        }
        /** @type {'injected'|'shown'} */
        let outcome = 'shown'
        if (shouldInject({ delivery: d, mode: await readMode() })) {
          try {
            const rule = await quietRule()
            if (rule?.board ? isBoard(d, rule, selfAddress) : !isBusy() && isQuiet(d.body, rule)) {
              const waiting = quietAck ? 'quiet_held' : 'injected'
              await held.add(instanceId, d, { quiet: quietAck, then: () => remember(instanceId, d.id, waiting) })
              seen.set(d.id, waiting)
              acks.push({ id: d.id, outcome: waiting })
              continue
            }
            // In the write of this moment, after what waited: a message never overtakes an older one.
            goingIn.push({
              d,
              last: (seqOf(d) ?? 0) >= (top.get(d.conversation_id) ?? 0),
              after: async () => {
                seen.set(d.id, 'injected')
                await remember(instanceId, d.id, 'injected')
                acks.push({ id: d.id, outcome: 'injected' })
              },
            })
            continue
          } catch (err) {
            log(`delivery ${d.id} not injected: ${err instanceof Error ? err.message : String(err)}`)
            continue // no ack: the hub's lease redelivers it
          }
        } else {
          shownLocally.set(d.id, d)
        }
        seen.set(d.id, outcome)
        await remember(instanceId, d.id, outcome)
        acks.push({ id: d.id, outcome })
      }
      if (goingIn.length > 0) {
        try {
          await held.flush(instanceId, (heldDs, _id, wrote) => together(heldDs, instanceId, wrote, goingIn))
        } catch (err) {
          // What went in already has its ack; the rest has none and the hub brings it again. The notices still go.
          log(`this poll's write was not completed: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      for (const n of (Array.isArray(data.notices) ? data.notices : []).filter(isHubNotice)) {
        const quiet = show !== undefined && isQuietNotice(n)
        try {
          // The hub marks a notice delivered when it serves it: if the log fails, the notice falls back to a turn.
          if (quiet) {
            const line = hubNoticeLine(n)
            if (line) {
              try { await show(`aviso del hub · ${line}`); continue } catch { /* falls back to a turn */ }
            }
          }
          const framed = frameHubNotice(n)
          if (framed) await adapter.inject(framed)
        } catch (err) {
          try { log(`hub notice ${n.id} not delivered: ${err instanceof Error ? err.message : String(err)}`) } catch { /* nothing left to report to */ }
        }
      }
      if (Array.isArray(data.strip)) {
        serverStrip = data.strip.filter(isDelivery)
        // The hub listed it and no longer does: it expired or was decided elsewhere. A full list says nothing about
        // what it leaves out (the hub cuts it before taking out the ones it sends in `messages`), and one accepted here but not delivered yet is still this terminal's to retry.
        if (serverStrip.length + batch.length < HUB_STRIP_MAX) {
          const here = new Set([...serverStrip, ...batch].map(d => d.id))
          const pending = await readPending(instanceId)
          for (const id of [...listed]) {
            if (here.has(id) || pending[id] || accepting.has(id)) continue
            shownLocally.delete(id)
            listed.delete(id)
          }
        }
        for (const d of serverStrip) listed.add(d.id)
        for (const d of serverStrip) if (onConversation) await onConversation(d)
      }
      await publish()
      return acks
    },

    /**
     * The person pressed Accept on a strip item.
     * @param {string} id
     * @param {{ instanceId: string, decide: (decision: 'accepted'|'rejected') => Promise<unknown>, ack: (a: Ack) => Promise<unknown> }} ctx
     * @returns {Promise<{ ok: boolean, error?: string }>}
     */
    async accept(id, ctx) {
      const d = currentStrip().find(x => x.id === id)
      if (!d) return { ok: false, error: 'ya no está en la franja' }
      const seenOutcome = new Map(await readSeen(ctx.instanceId)).get(id)
      if (seenOutcome !== 'injected') {
        const verdict = onStripAccept(d)
        if (!(await readPending(ctx.instanceId))[id]) {
          accepting.add(id)
          try {
            await ctx.decide(verdict.decide)
          } catch (err) {
            accepting.delete(id)
            decided.add(id)
            shownLocally.delete(id)
            await publish()
            return { ok: false, error: refusal(err, 'el hub no aceptó la decisión') }
          }
          try {
            await updatePending(ctx.instanceId, p => void (p[id] = d))
          } finally {
            accepting.delete(id)
          }
        }
        try {
          await inject(d, ctx.instanceId)
        } catch (err) {
          return { ok: false, error: `aceptado, pero no se pudo entregar (se reintenta solo): ${err instanceof Error ? err.message : String(err)}` }
        }
        await remember(ctx.instanceId, id, 'injected')
        await updatePending(ctx.instanceId, p => void delete p[id])
      }
      decided.add(id)
      shownLocally.delete(id)
      await publish()
      try {
        await ctx.ack({ id, outcome: 'injected' })
      } catch (err) {
        log(`ack for ${id} failed: ${err instanceof Error ? err.message : String(err)}`)
      }
      return { ok: true }
    },

    /**
     * The person pressed Reject on a strip item.
     * @param {string} id
     * @param {{ decide: (decision: 'accepted'|'rejected') => Promise<unknown> }} ctx
     * @returns {Promise<{ ok: boolean, error?: string }>}
     */
    async reject(id, ctx) {
      const d = currentStrip().find(x => x.id === id)
      if (!d) return { ok: false, error: 'ya no está en la franja' }
      let error
      try {
        await ctx.decide(onStripReject(d).decide)
      } catch (err) {
        error = refusal(err, 'el hub no registró el rechazo')
      }
      decided.add(id)
      shownLocally.delete(id)
      await publish()
      return error ? { ok: false, error } : { ok: true }
    },
  }
}

/** @typedef {ReturnType<typeof createInboundHandler>} InboundHandler */
