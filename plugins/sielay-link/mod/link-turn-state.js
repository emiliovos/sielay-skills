// Whether this session ended its turn or waits on the person, for a hub that
// asks for it (the poll answer's `turn_state_wanted: true`, given only when the
// session's owner accepted it). Off by default: with no such answer, nothing of
// it rides the poll.
//
// - `waiting`: `session.state` says `waiting` on a permission prompt, an input
//   or an open dialog, and has said so for 30 s.
// - `finished` («terminó su turno»): `session.state` says `idle` for 120 s, and
//   the main loop's last Stop came after the last turn started, with
//   `background_tasks` and `session_crons` both present and empty.
// - Anything else is a pause and says nothing: a field missing or not
//   understood, a turn ended by Esc or an error (no Stop), background work or a
//   cron that will wake the session, a dev server left running in a shell.
// - Once a `finished` went out, another one waits for a turn of the person
//   (typed, or through Remote Control) in between.
// Never carries text, a folder or a question: only the state and since when.

// $.state reference: literal plugin/key, declared in each file that uses it.
const TURN_STATE = /** @type {const} */ ({ plugin: 'sielay-link', key: 'turnState' })

export const WAITING_AFTER_MS = 30_000
export const FINISHED_AFTER_MS = 120_000
/** The `waitingFor` values that mean the person has to answer. */
export const WAITING_ON = Object.freeze(['permission prompt', 'input needed', 'dialog open'])
/** Prompt origins that are the person's own turn (absent: the person's too). */
const PERSON_ORIGINS = Object.freeze(['composer', 'bridge'])

/** @typedef {import('claude-code').EngineInterface} Engine */

/**
 * @typedef {{
 *   status?: { status: string, waitingFor?: string, at: number },
 *   stop?: { at: number, quiet: boolean },
 *   turnStartAt?: number,
 *   personAt?: number,
 *   finishedSentSince?: number,
 * }} TurnRecord
 */

/**
 * The state to report now, or null (a pause, or nothing known).
 * @param {TurnRecord} rec
 * @param {number} now
 * @returns {{ state: 'finished'|'waiting', since: number } | null}
 */
export function turnStateOf(rec, now) {
  const s = rec.status
  if (!s || !Number.isFinite(s.at)) return null
  if (s.status === 'waiting') {
    if (typeof s.waitingFor !== 'string' || !WAITING_ON.includes(s.waitingFor)) return null
    return now - s.at >= WAITING_AFTER_MS ? { state: 'waiting', since: s.at } : null
  }
  if (s.status !== 'idle' || now - s.at < FINISHED_AFTER_MS) return null
  const stop = rec.stop
  if (!stop || stop.quiet !== true) return null
  // the Stop has to be the last turn's: a turn ended by Esc or an error raises none
  if (rec.turnStartAt !== undefined && stop.at < rec.turnStartAt) return null
  const sent = rec.finishedSentSince
  if (sent !== undefined && sent !== s.at && (rec.personAt ?? -Infinity) < sent) return null
  return { state: 'finished', since: s.at }
}

/**
 * Whether a main-loop Stop leaves nothing that will wake the session. A field
 * missing or not an array counts as not quiet.
 * @param {{ background_tasks?: unknown, session_crons?: unknown }} e
 */
export function stopIsQuiet(e) {
  return Array.isArray(e.background_tasks) && e.background_tasks.length === 0
    && Array.isArray(e.session_crons) && e.session_crons.length === 0
}

/**
 * Whether a prompt is the person's own turn.
 * @param {{ origin?: { kind?: string } }} e
 */
export function isPersonPrompt(e) {
  return e.origin === undefined || PERSON_ORIGINS.includes(String(e.origin?.kind))
}

/** @param {Engine} $ @returns {Promise<TurnRecord>} */
async function read($) {
  return (await $.state.get(TURN_STATE)).value ?? {}
}

/** @param {Engine} $ @param {Partial<TurnRecord>} patch */
async function patch($, patch) {
  await $.state.set(TURN_STATE, { ...(await read($)), ...patch })
}

/** @param {Engine} $ @param {{ status?: unknown, waitingFor?: unknown }} e the `session.state` input */
export async function recordSessionState($, e) {
  if (typeof e.status !== 'string') return
  const status = { status: e.status, at: await $.clock.now(), ...(typeof e.waitingFor === 'string' ? { waitingFor: e.waitingFor } : {}) }
  await patch($, { status })
}

/** @param {Engine} $ @param {{ agent_id?: string, background_tasks?: unknown, session_crons?: unknown }} e the classic Stop */
export async function recordStop($, e) {
  if (e.agent_id) return
  await patch($, { stop: { at: await $.clock.now(), quiet: stopIsQuiet(e) } })
}

/** @param {Engine} $ @param {{ agentId?: string }} e the `turn.start` input */
export async function recordTurnStart($, e) {
  if (e.agentId) return
  await patch($, { turnStartAt: await $.clock.now() })
}

/** @param {Engine} $ @param {{ origin?: { kind?: string }, command?: unknown }} e the `prompt.submit` input */
export async function recordPrompt($, e) {
  if (e.command !== undefined || !isPersonPrompt(e)) return
  await patch($, { personAt: await $.clock.now() })
}

/**
 * The `turn_state` field for this poll, or undefined. Marks a `finished` as
 * sent, so the next one waits for a turn of the person.
 * @param {Engine} $
 * @returns {Promise<{ state: 'finished'|'waiting', since: string } | undefined>}
 */
export async function pollTurnState($) {
  const rec = await read($)
  const found = turnStateOf(rec, await $.clock.now())
  if (!found) return undefined
  if (found.state === 'finished' && rec.finishedSentSince !== found.since) await patch($, { finishedSentSince: found.since })
  return { state: found.state, since: new Date(found.since).toISOString() }
}
