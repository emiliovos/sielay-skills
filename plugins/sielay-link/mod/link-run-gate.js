// The client's run gate. Pure (no `$`).
//
// A peer's message runs on its own only when the hub said run=1 with gate=auto AND this
// session is in an auto-run mode (bypassPermissions or auto, link-mode-freshness.js)
// with a fresh reading, checked at the moment
// of injecting (never from a value cached at poll time). Everything else goes
// to the strip, where only a person's Accept keystroke runs it. A person's
// "release" on the dashboard counts as that Accept: the hub then sends the
// message as gate=accepted (below). The model has no tool to decide or release anything.
//
// One more case runs: run=1 with gate=accepted. The hub sends that only for a
// message a person already decided: released or accepted on the dashboard, or accepted
// in this terminal and whose `injected` ack never arrived (the lease expired). It
// keeps redelivering it until the ack arrives. It is injected as-is, in any
// mode; the dedupe by id keeps it from running twice.

import { isAutoRunMode } from './link-mode-freshness.js'

/**
 * A mode confirmed only by the terminal (`source: 'screen'`) runs messages of
 * this session's own person, never another person's. The hub says so by account
 * (`from.same_person`); a hub that does not say it runs nothing this way.
 * @param {{ delivery: { run?: unknown, gate?: unknown, from?: { same_person?: unknown } | null }, mode: { mode?: unknown, fresh?: unknown, source?: unknown } }} input
 * @returns {boolean}
 */
export function shouldInject({ delivery, mode }) {
  if (delivery.run !== 1) return false
  if (delivery.gate === 'accepted') return true
  if (mode.source === 'screen' && delivery.from?.same_person !== true) return false
  return delivery.gate === 'auto' && isAutoRunMode(mode.mode) && mode.fresh === true
}

/**
 * The person pressed Accept: that keystroke is the confirmation, so the
 * message is decided `accepted` and injected regardless of the mode.
 *
 * @param {{ id?: string }} _delivery
 * @returns {{ decide: 'accepted', inject: true }}
 */
export function onStripAccept(_delivery) {
  return { decide: 'accepted', inject: true }
}

/**
 * @param {{ id?: string }} _delivery
 * @returns {{ decide: 'rejected', inject: false }}
 */
export function onStripReject(_delivery) {
  return { decide: 'rejected', inject: false }
}
