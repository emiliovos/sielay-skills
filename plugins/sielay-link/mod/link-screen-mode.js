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
const FOOTER = /^ {2}⏵⏵ (auto mode|bypass permissions) on(?= \(| ·|$)/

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
  // The footer closes the screen: text after it (a shell prompt) means the box was left by a process that died.
  const below = lines.slice(bottom + 1).filter(l => l !== '')
  const mode = below.filter(l => l.includes('⏵⏵')).length === 1 ? FOOTER.exec(below[below.length - 1])?.[1] : undefined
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
