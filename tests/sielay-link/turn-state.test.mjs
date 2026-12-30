import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  turnStateOf, stopIsQuiet, isPersonPrompt, recordSessionState, recordStop, recordTurnStart, recordPrompt, pollTurnState,
  WAITING_AFTER_MS, FINISHED_AFTER_MS, WAITING_ON,
} from '../../plugins/sielay-link/mod/link-turn-state.js'

const S = 1000
const idleAt = (at, extra = {}) => ({ status: { status: 'idle', at }, stop: { at: at - 300, quiet: true }, turnStartAt: at - 5 * S, ...extra })

test('the thresholds are 30 s for a wait and 120 s for a finished turn', () => {
  assert.equal(WAITING_AFTER_MS, 30 * S)
  assert.equal(FINISHED_AFTER_MS, 120 * S)
  assert.deepEqual([...WAITING_ON], ['permission prompt', 'input needed', 'dialog open'])
})

test('nothing known: no state', () => {
  assert.equal(turnStateOf({}, 10 * S), null)
})

test('busy is never reported', () => {
  assert.equal(turnStateOf({ status: { status: 'busy', at: 0 } }, 600 * S), null)
})

for (const waitingFor of ['permission prompt', 'input needed', 'dialog open']) {
  test(`waiting on «${waitingFor}» is reported only after 30 s, with since = when it began`, () => {
    const rec = { status: { status: 'waiting', waitingFor, at: 100 * S } }
    assert.equal(turnStateOf(rec, 129 * S), null)
    assert.deepEqual(turnStateOf(rec, 130 * S), { state: 'waiting', since: 100 * S })
  })
}

test('a permission approved at once (shorter than 30 s) says nothing', () => {
  // measured: permission prompt, then busy 49 s later; here it is answered in 5 s
  const rec = { status: { status: 'busy', at: 105 * S } }
  assert.equal(turnStateOf(rec, 200 * S), null)
})

for (const waitingFor of ['goal proposal', 'sandbox request', 'worker request', undefined, 42]) {
  test(`waiting on ${JSON.stringify(waitingFor)} is not a question to the person: no state`, () => {
    assert.equal(turnStateOf({ status: { status: 'waiting', waitingFor, at: 0 } }, 600 * S), null)
  })
}

test('idle for 120 s after a quiet Stop of the last turn: finished, since = when idle began', () => {
  const rec = idleAt(100 * S)
  assert.equal(turnStateOf(rec, 219 * S), null)
  assert.deepEqual(turnStateOf(rec, 220 * S), { state: 'finished', since: 100 * S })
})

test('an idle of 38 ms before a woken turn never reaches 120 s: the next state replaces it', () => {
  // measured: idle, then busy 38 ms later when a task notification woke the session
  const rec = { ...idleAt(100 * S), status: { status: 'busy', at: 100 * S + 38 } }
  assert.equal(turnStateOf(rec, 300 * S), null)
})

test('a Stop that leaves background work or a cron is a pause', () => {
  const rec = idleAt(100 * S, { stop: { at: 99 * S, quiet: false } })
  assert.equal(turnStateOf(rec, 600 * S), null)
})

test('no Stop at all (Esc, an API error) is a pause', () => {
  const { stop: _stop, ...rec } = idleAt(100 * S)
  assert.equal(turnStateOf(rec, 600 * S), null)
})

test('a Stop older than the last turn start belongs to an earlier turn: a pause', () => {
  // the last turn ended by Esc, so it raised no Stop of its own
  const rec = idleAt(100 * S, { stop: { at: 50 * S, quiet: true }, turnStartAt: 90 * S })
  assert.equal(turnStateOf(rec, 600 * S), null)
})

test('after a finished went out, another one waits for a turn of the person', () => {
  const sent = idleAt(100 * S, { finishedSentSince: 100 * S, personAt: 90 * S })
  // the same idle stretch is reported again (the hub dedupes by since)
  assert.deepEqual(turnStateOf(sent, 300 * S), { state: 'finished', since: 100 * S })
  // a turn not of the person (a link message ran) and a new idle stretch: nothing
  const again = idleAt(400 * S, { finishedSentSince: 100 * S, personAt: 90 * S })
  assert.equal(turnStateOf(again, 600 * S), null)
  // the person typed after the first one: the new one goes
  const typed = idleAt(400 * S, { finishedSentSince: 100 * S, personAt: 200 * S })
  assert.deepEqual(turnStateOf(typed, 600 * S), { state: 'finished', since: 400 * S })
})

test('a wait is reported even after a finished went out', () => {
  const rec = { status: { status: 'waiting', waitingFor: 'permission prompt', at: 400 * S }, finishedSentSince: 100 * S, personAt: 90 * S }
  assert.deepEqual(turnStateOf(rec, 500 * S), { state: 'waiting', since: 400 * S })
})

test('stopIsQuiet: both lists present and empty', () => {
  assert.equal(stopIsQuiet({ background_tasks: [], session_crons: [] }), true)
  // measured shapes: a background shell, a subagent, a cron
  assert.equal(stopIsQuiet({ background_tasks: [{ id: 'b1', type: 'shell', status: 'running' }], session_crons: [] }), false)
  assert.equal(stopIsQuiet({ background_tasks: [{ id: 'a1', type: 'subagent', status: 'running' }], session_crons: [] }), false)
  assert.equal(stopIsQuiet({ background_tasks: [], session_crons: [{ id: 'c1', cron: '*/5 * * * *' }] }), false)
})

test('stopIsQuiet: a missing or malformed field is not quiet', () => {
  assert.equal(stopIsQuiet({}), false)
  assert.equal(stopIsQuiet({ background_tasks: [] }), false)
  assert.equal(stopIsQuiet({ session_crons: [] }), false)
  assert.equal(stopIsQuiet({ background_tasks: 'none', session_crons: [] }), false)
})

test('isPersonPrompt: typed, Remote Control or unstamped; never a plugin, a task or a schedule', () => {
  assert.equal(isPersonPrompt({}), true)
  assert.equal(isPersonPrompt({ origin: { kind: 'composer' } }), true)
  assert.equal(isPersonPrompt({ origin: { kind: 'bridge' } }), true)
  for (const kind of ['plugin', 'task-notification', 'scheduled-trigger', 'sdk', 'unclassified']) {
    assert.equal(isPersonPrompt({ origin: { kind } }), false, kind)
  }
})

/** A `$` with an in-memory state and a clock the test sets. */
function fake$() {
  const m = new Map()
  const clock = { t: 0 }
  const $ = {
    clock: { now: async () => clock.t },
    state: {
      get: async ref => ({ value: structuredClone(m.get(ref.key)) }),
      set: async (ref, v) => void m.set(ref.key, structuredClone(v)),
    },
  }
  return { $, clock, m }
}

test('the recorders replay a measured quiet turn into a finished after 120 s', async () => {
  const { $, clock } = fake$()
  clock.t = 10 * S; await recordPrompt($, { origin: { kind: 'composer' } })
  clock.t = 10 * S + 100; await recordSessionState($, { status: 'busy' })
  clock.t = 10 * S + 200; await recordTurnStart($, {})
  clock.t = 40 * S; await recordStop($, { background_tasks: [], session_crons: [] })
  clock.t = 40 * S + 300; await recordSessionState($, { status: 'idle' })
  clock.t = 100 * S
  assert.equal(await pollTurnState($), undefined)
  clock.t = 40 * S + 300 + FINISHED_AFTER_MS
  assert.deepEqual(await pollTurnState($), { state: 'finished', since: new Date(40 * S + 300).toISOString() })
})

test('a subagent Stop or turn start does not count as the main loop', async () => {
  const { $, clock } = fake$()
  clock.t = 10 * S; await recordTurnStart($, {})
  clock.t = 20 * S; await recordStop($, { background_tasks: [], session_crons: [] })
  clock.t = 25 * S; await recordTurnStart($, { agentId: 'a1' })
  clock.t = 26 * S; await recordStop($, { agent_id: 'a1', background_tasks: [{ id: 'x', type: 'shell', status: 'running' }], session_crons: [] })
  clock.t = 30 * S; await recordSessionState($, { status: 'idle' })
  clock.t = 30 * S + FINISHED_AFTER_MS
  assert.equal((await pollTurnState($))?.state, 'finished')
})

test('pollTurnState marks a finished as sent; a non-person turn then holds the next one', async () => {
  const { $, clock, m } = fake$()
  clock.t = 1 * S; await recordPrompt($, {})
  clock.t = 2 * S; await recordTurnStart($, {})
  clock.t = 3 * S; await recordStop($, { background_tasks: [], session_crons: [] })
  clock.t = 4 * S; await recordSessionState($, { status: 'idle' })
  clock.t = 200 * S
  assert.equal((await pollTurnState($))?.state, 'finished')
  assert.equal(m.get('turnState').finishedSentSince, 4 * S)
  // a link message runs a turn (plugin origin: not the person)
  clock.t = 300 * S; await recordPrompt($, { origin: { kind: 'plugin', name: 'sielay-link' } })
  clock.t = 301 * S; await recordTurnStart($, {})
  clock.t = 302 * S; await recordStop($, { background_tasks: [], session_crons: [] })
  clock.t = 303 * S; await recordSessionState($, { status: 'idle' })
  clock.t = 600 * S
  assert.equal(await pollTurnState($), undefined)
})

/** A quiet main turn: prompt (when given), turn start, quiet Stop, then idle. */
async function quietTurn($, clock, t, prompt) {
  if (prompt) { clock.t = t; await recordPrompt($, prompt) }
  clock.t = t + 1 * S; await recordTurnStart($, {})
  clock.t = t + 2 * S; await recordStop($, { background_tasks: [], session_crons: [] })
  clock.t = t + 3 * S; await recordSessionState($, { status: 'idle' })
}

test('a skill called with a slash is a turn of the person: after a finished, it works, ends and is reported again', async () => {
  const { $, clock } = fake$()
  await quietTurn($, clock, 1 * S, { origin: { kind: 'composer' } })
  clock.t = 200 * S
  assert.equal((await pollTurnState($))?.state, 'finished')
  await quietTurn($, clock, 300 * S, { command: 'si:checkpoint', origin: { kind: 'composer' } })
  clock.t = 600 * S
  assert.deepEqual(await pollTurnState($), { state: 'finished', since: new Date(303 * S).toISOString() })
})

test('a prompt another hook discarded starts no turn: a later plugin turn does not count as the person', async () => {
  const { $, clock } = fake$()
  await quietTurn($, clock, 1 * S, {})
  clock.t = 200 * S
  assert.equal((await pollTurnState($))?.state, 'finished')
  // typed, but no turn.start follows it
  clock.t = 300 * S; await recordPrompt($, { origin: { kind: 'composer' } })
  // a link message runs a turn a minute later
  await quietTurn($, clock, 360 * S, { origin: { kind: 'plugin', name: 'sielay-link' } })
  clock.t = 700 * S
  assert.equal(await pollTurnState($), undefined)
})

test('a turn start and a session.state landing together keep both fields', async () => {
  const { $, clock, m } = fake$()
  const get = $.state.get
  // a slow read: without one write at a time, the second write drops the first's field
  $.state.get = async ref => { await new Promise(r => setImmediate(r)); return get(ref) }
  clock.t = 10 * S
  await Promise.all([recordTurnStart($, {}), recordSessionState($, { status: 'busy' }), recordStop($, { background_tasks: [], session_crons: [] })])
  const rec = m.get('turnState')
  assert.equal(rec.turnStartAt, 10 * S)
  assert.equal(rec.status.status, 'busy')
  assert.equal(rec.stop.quiet, true)
})

test('a session.state without a status is ignored', async () => {
  const { $, m } = fake$()
  await recordSessionState($, {})
  assert.equal(m.get('turnState'), undefined)
})

test('the poll loop hands every answer to onAnswer, so a hub can turn the field on and off', async () => {
  const { createPollLoop } = await import('../../plugins/sielay-link/mod/link-poll-loop.js')
  const answers = [{ turn_state_wanted: true, poll_after_ms: 0 }, { poll_after_ms: 0 }]
  const seen = []
  const timers = []
  let n = 0
  const loop = createPollLoop({
    schedule: (ms, fn) => timers.push(fn),
    getClient: () => ({ poll: async () => answers[n++] }),
    buildSession: async () => ({ instance_id: 'i1' }),
    handler: { handlePoll: async () => [] },
    isOff: async () => false,
    onAnswer: data => seen.push(data?.turn_state_wanted === true),
    now: () => 0,
  })
  loop.start()
  for (let i = 0; i < 2; i++) {
    timers.shift()()
    await new Promise(r => setImmediate(r))
    await new Promise(r => setImmediate(r))
  }
  loop.stop()
  assert.deepEqual(seen, [true, false])
})

test('the runtime takes every poll answer anew and a new token turns the field off', async () => {
  const { createRuntime, applyPollAnswer, activateToken } = await import('../../plugins/sielay-link/mod/link-runtime.js')
  const rt = createRuntime({})
  assert.equal(rt.turnStateWanted, false)
  applyPollAnswer(rt, { turn_state_wanted: true })
  assert.equal(rt.turnStateWanted, true)
  applyPollAnswer(rt, {})
  assert.equal(rt.turnStateWanted, false)
  applyPollAnswer(rt, { turn_state_wanted: 'yes' })
  assert.equal(rt.turnStateWanted, false)
  applyPollAnswer(rt, null)
  assert.equal(rt.turnStateWanted, false)
  applyPollAnswer(rt, { turn_state_wanted: true })
  rt.hubUrl = 'https://sielay.cloud'
  const { $ } = fake$()
  await activateToken($, rt, 'tok-2', 'pairing')
  assert.equal(rt.turnStateWanted, false)
})
