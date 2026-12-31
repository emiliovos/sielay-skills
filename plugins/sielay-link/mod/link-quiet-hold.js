// A progress note need not wake an idle session: reading it costs a whole turn
// over the full context. Opt-in with SIELAY_LINK_QUIET_HEADERS (headers split
// by «|», same syntax as SIELAY_LINK_SEND_HEADERS): a message whose first line
// starts with one of them, reaching an idle session, waits for that session's
// next turn or SIELAY_LINK_QUIET_MAX_MIN minutes, whichever comes first.
// `<header> FINAL` always wakes: it says the work ended and someone waits on it.
// SIELAY_LINK_QUIET_MAX_MIN=turno is the inbox mode: the message waits for the
// session's next turn, or UNTIL_TURN_MAX_H hours (then it goes in with everything
// held, opening a turn, so nothing stays unread with no trace). Only one that asks
// nothing waits: a «?» or «¿», or DUDA(S), ALERTA(S), DECISIÓN/DECISIONES or FINAL
// anywhere in it, in any case («AVANCE final», «AVANCE · FINAL»), wakes the session
// at once. So does ENCARGO(S), in capitals only: «encargo» is an everyday word in a
// progress note. One that carries a command to run or has a line starting with an
// instruction («corre…», «revisa…», link-orders-text.js) wakes too. A request in other
// words still waits, up to the limit. Without «turno» nothing changes, so a machine that does not set it
// keeps waking as before. SIELAY_LINK_QUIET_MAX_MIN=tablero is the board mode
// (link-board.js): more kinds wait, even inside a turn, and go in as one digest.
// Pure (no `$`): the store, the clock and the delivery are injected.

import { givesOrders } from './link-orders-text.js'
import { parseSendHeaders } from './link-send-headers.js'

export const DEFAULT_QUIET_MAX_MIN = 10

/** The value of SIELAY_LINK_QUIET_MAX_MIN that turns the inbox mode on. */
export const UNTIL_TURN = 'turno'

/** Hours an AVANCE may wait in the inbox mode before it goes in on its own. */
export const UNTIL_TURN_MAX_H = 4

/** The value of SIELAY_LINK_QUIET_MAX_MIN that turns the board mode on (link-board.js). */
export const BOARD = 'tablero'

/** Messages per board digest: more go in as several digests in a row, so every line names its sender and conversation. */
export const BOARD_DIGEST_MAX = 30

/** Minutes the oldest message may wait on the board before the digest opens a turn. */
export const BOARD_MAX_MIN = 60

const ASKS = /[?¿]|(?<![\p{L}\p{N}])(?:DUDAS?|ALERTAS?|DECISI[OÓ]N|DECISIONES|FINAL)(?![\p{L}\p{N}])/iu
const ASSIGNS = /(?<![\p{L}\p{N}])ENCARGOS?(?![\p{L}\p{N}])/u

/**
 * In doubt it wakes: a question mark, one of the waking headers (or its plural) or FINAL anywhere, in any case, or ENCARGO in capitals.
 * @param {unknown} body @returns {boolean} whether the message asks or warns about something
 */
export function asksSomething(body) {
  return typeof body !== 'string' || ASKS.test(body) || ASSIGNS.test(body)
}

/**
 * @typedef {{ re: RegExp, wake: RegExp, maxMs: number, untilTurn?: boolean, board?: boolean }} QuietRule
 * @typedef {import('./link-inbound-framing.js').Delivery} Delivery
 * @typedef {import('./link-inbound-store.js').HeldMessage} HeldMessage
 */

/**
 * @param {string | undefined | null} spec the headers variable
 * @param {string | undefined | null} [maxMin] the minutes variable; «turno» is the inbox mode, «tablero» the board mode, anything else but a positive number means the default
 * @returns {QuietRule | null} the rule, or null when nothing is held
 */
export function parseQuietRule(spec, maxMin) {
  const rule = parseSendHeaders(spec)
  if (!rule) return null
  const wake = new RegExp(`${rule.re.source}\\s+FINAL(?![\\p{L}\\p{N}])`, 'u')
  const mode = String(maxMin ?? '').trim().toLowerCase()
  if (mode === BOARD) return { re: rule.re, wake, maxMs: BOARD_MAX_MIN * 60_000, untilTurn: true, board: true }
  if (mode === UNTIL_TURN) return { re: rule.re, wake, maxMs: UNTIL_TURN_MAX_H * 3_600_000, untilTurn: true }
  const minutes = Number(maxMin)
  return {
    re: rule.re,
    wake,
    maxMs: (minutes > 0 ? minutes : DEFAULT_QUIET_MAX_MIN) * 60_000,
  }
}

/**
 * @param {unknown} body the message body
 * @param {QuietRule | null} rule
 * @returns {boolean} whether the message may wait instead of waking the session
 */
export function isQuiet(body, rule) {
  if (!rule || typeof body !== 'string') return false
  const first = body.split('\n').map(l => l.trim()).find(Boolean) ?? ''
  return rule.re.test(first) && !rule.wake.test(first) && !(rule.untilTurn && (asksSomething(body) || givesOrders(body, rule.re)))
}

/**
 * Delivers held messages together with the ones that arrived at the same moment, in as
 * few writes as fit; answers the ids of the held ones that went in. It must not throw for
 * a failed write: what did not go in stays held, and the caller logs it.
 * @typedef {(held: Delivery[], instanceId: string, wrote: (ids: Set<string>) => Promise<void>) => Promise<Set<string>>} Together
 *   `wrote` right after the write that took held ones, before any other write: they leave the queue at once
 */

/**
 * @param {{
 *   readHeld: (instanceId: string) => Promise<HeldMessage[]>,
 *   writeHeld: (instanceId: string, held: HeldMessage[]) => Promise<void>,
 *   quietRule: () => Promise<QuietRule | null>,
 *   isBusy: () => boolean,
 *   now: () => number | Promise<number>,
 *   mayRun: (d: Delivery) => Promise<boolean>,
 *   inject: (d: Delivery, instanceId: string) => Promise<void>,
 *   digest?: (ds: Delivery[], instanceId: string) => Promise<void>,
 *   onReleased?: (h: HeldMessage, instanceId: string) => Promise<void>,
 *   log: (msg: string) => void,
 *   deliverAll?: Together,
 * }} deps `digest` delivers in the board mode: all that may run, in one go; `deliverAll`, when given, takes every held
 *   message that may run in one call (with what arrived at that moment) and answers which of them went in; `onReleased`
 *   hears of each held message that went in
 */
export function createHeldQueue({ readHeld, writeHeld, quietRule, isBusy, now, mayRun, inject, deliverAll, digest, onReleased, log }) {
  /** Polls and turn starts overlap: the list is touched one at a time, so nothing goes in twice. */
  /** @type {Promise<unknown>} */
  let queue = Promise.resolve()
  /** @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
  function oneAtATime(fn) {
    const run = queue.then(fn, fn)
    queue = run.catch(() => {})
    return run
  }

  /** It already went in: a failure here is only logged, never a second delivery. @param {HeldMessage} h @param {string} instanceId */
  async function released(h, instanceId) {
    try {
      await onReleased?.(h, instanceId)
    } catch (err) {
      log(`held ${h.delivery.id} released but not marked: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  /**
   * Delivers what is held, oldest first, while the run gate still allows it: a mode
   * that changed while it waited keeps it waiting. A failure keeps it for the next try.
   * `together` (or `deliverAll`) takes them all in one call, with what arrived at that
   * moment; it runs inside the queue, so a flush that starts meanwhile cannot take them too.
   * @param {string} instanceId @param {Together} [together]
   */
  function flush(instanceId, together = deliverAll) {
    return oneAtATime(async () => {
      const left = await readHeld(instanceId)
      if (digest && left.length > 0 && (await quietRule())?.board) {
        await boardFlush(left, instanceId)
        if (together && together !== deliverAll) await together([], instanceId)
        return
      }
      if (together) {
        let n = 0
        while (n < left.length && (await mayRun(left[n].delivery))) n++
        if (n === 0 && together === deliverAll) return
        // Out of the queue as soon as their write went in: a restart after it never brings them twice.
        await together(left.slice(0, n).map(h => h.delivery), instanceId, async ids => {
          await writeHeld(instanceId, left.filter(h => !ids.has(h.delivery.id)))
          for (const h of left) if (ids.has(h.delivery.id)) await released(h, instanceId)
        })
        return
      }
      while (left.length > 0) {
        const { delivery } = left[0]
        if (!(await mayRun(delivery))) return
        try {
          await inject(delivery, instanceId)
        } catch (err) {
          log(`held ${delivery.id} not delivered yet: ${err instanceof Error ? err.message : String(err)}`)
          return
        }
        const [went] = left.splice(0, 1)
        await writeHeld(instanceId, left)
        await released(went, instanceId)
      }
    })
  }

  /** The board mode's flush: digests of what may run, oldest first. @param {HeldMessage[]} left @param {string} instanceId */
  async function boardFlush(left, instanceId) {
    let n = 0
    while (n < left.length && (await mayRun(left[n].delivery))) n++
    // In digests of BOARD_DIGEST_MAX: each one leaves the held queue as soon as it went in,
    // so a failure or a restart halfway never sends the earlier ones twice.
    for (let i = 0; i < n; i += BOARD_DIGEST_MAX) {
      const end = Math.min(n, i + BOARD_DIGEST_MAX)
      try {
        await digest?.(left.slice(i, end).map(h => h.delivery), instanceId)
      } catch (err) {
        log(`board digest not delivered yet: ${err instanceof Error ? err.message : String(err)}`)
        return
      }
      await writeHeld(instanceId, left.slice(end))
      for (const h of left.slice(i, end)) await released(h, instanceId)
    }
  }

  return {
    flush,

    /**
     * A dead instance's held messages join this one's (no duplicates by delivery id,
     * oldest first), through the same queue as add and flush.
     * @param {string} fromId @param {string} toId @returns {Promise<number>} how many were added
     */
    adopt(fromId, toId) {
      return oneAtATime(async () => {
        if (fromId === toId) return 0
        const theirs = await readHeld(fromId)
        if (theirs.length === 0) return 0
        const mine = await readHeld(toId)
        const have = new Set(mine.map(h => h.delivery.id))
        const moved = theirs.filter(h => !have.has(h.delivery.id))
        if (moved.length > 0) await writeHeld(toId, [...mine, ...moved].sort((x, y) => x.at - y.at))
        await writeHeld(fromId, [])
        return moved.length
      })
    },

    /**
     * `quiet` marks one the hub is told is waiting. `then` runs before any flush can
     * take the message, so what it writes never lands after the release's own.
     * @param {string} instanceId @param {Delivery} delivery
     * @param {{ quiet?: boolean, then?: () => Promise<void> }} [opts]
     */
    async add(instanceId, delivery, { quiet = false, then } = {}) {
      const at = await now()
      await oneAtATime(async () => {
        await writeHeld(instanceId, [...(await readHeld(instanceId)), { delivery, at, ...(quiet ? { quiet } : {}) }])
        await then?.()
      })
    },

    /**
     * What a poll does: a running turn takes the list at no cost (a turn start the hook
     * missed, as after a reload); an idle session only once the oldest is due. All of it
     * then: the turn that opens has room for the rest.
     * @param {string} instanceId
     */
    async flushIfDue(instanceId) {
      const [oldest] = await readHeld(instanceId)
      if (!oldest) return
      const rule = await quietRule()
      // The board waits for a turn start even inside a turn: a poll would otherwise send a digest per message.
      if ((isBusy() && !rule?.board) || !rule || (await now()) - oldest.at >= rule.maxMs) await flush(instanceId)
    },
  }
}
