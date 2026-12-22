// The mode read off this session's own terminal, for when the hooks have not
// shown one yet (just relaunched) or the last reading is too old. Pure (no `$`).
//
// It only ever confirms `auto` or `bypassPermissions`. Any doubt (a dialog
// instead of the input box, two footers, another text) answers undefined, and
// the message waits in the strip as before.

import { splitAddress } from './link-render-text.js'

/** A full-width rule of the input box; the upper one may carry the session's name. */
const RULE = /^─{10,}(?: [^─]+ ─*)?$/
const PROMPT = /^❯/
/** Claude Code's own footer line, with nothing before its two-space indent. */
const FOOTER = /^ {2}⏵⏵ (auto mode|bypass permissions) on(?= \(shift\+tab| · |$)/
/** What Claude Code paints under its footer: the remote-control mark and the list of background agents. */
const UNDER_FOOTER = /^(?: {10,}\/rc| {2}[●◯] .+)$/

/**
 * @param {unknown} screen the visible pane, as `tmux capture-pane -p` prints it
 * @returns {'auto'|'bypassPermissions'|undefined}
 */
export function screenMode(screen) {
  if (typeof screen !== 'string') return undefined
  const lines = screen.split('\n').map(l => l.trimEnd())
  const rules = lines.flatMap((l, i) => (RULE.test(l) ? [i] : []))
  const [top, bottom] = rules.slice(-2)
  // What sits under the box is painted by Claude Code; above it is conversation, which a peer can write.
  if (bottom === undefined || !PROMPT.test(lines[top + 1] ?? '')) return undefined
  // Any other text under the footer (a shell prompt) means the box was left by a process that died.
  const below = lines.slice(bottom + 1).filter(l => l !== '')
  const at = below.findIndex(l => l.includes('⏵⏵'))
  const under = below.slice(at + 1)
  const mode = at >= 0 && under.every(l => UNDER_FOOTER.test(l) && !l.includes('⏵⏵')) ? FOOTER.exec(below[at])?.[1] : undefined
  if (!mode) return undefined
  return mode === 'auto mode' ? 'auto' : 'bypassPermissions'
}

/**
 * Whether both addresses (`person/machine/session`, given by the hub) belong to the same person.
 * @param {unknown} a @param {unknown} b
 */
export function sameOwner(a, b) {
  const one = splitAddress(/** @type {string} */ (a))
  const two = splitAddress(/** @type {string} */ (b))
  return one !== null && two !== null && one.person === two.person
}
