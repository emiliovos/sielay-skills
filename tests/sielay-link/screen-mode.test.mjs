// A mode the hooks have not shown may be confirmed by the session's own
// terminal, and then only for messages of the same person.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { screenMode } from '../../plugins/sielay-link/mod/link-screen-mode.js'
import { shouldInject } from '../../plugins/sielay-link/mod/link-run-gate.js'
import { readMode } from '../../plugins/sielay-link/mod/link-session-payload.js'
import { createDeliveryAdapter } from '../../plugins/sielay-link/mod/link-delivery-adapter.js'
import { createInboundHandler } from '../../plugins/sielay-link/mod/link-inbound-handler.js'

const RULE = '─'.repeat(80)
const NAMED = `${'─'.repeat(69)} sielay-3 ─`
const BYPASS = '  ⏵⏵ bypass permissions on (shift+tab to cycle)'
const AUTO = '  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt'
const screen = (footer, { above = '● Listo.', typed = '❯ ' } = {}) => [above, NAMED, typed, RULE, '  Opus  48%', footer, ''].join('\n')

test('the footer under the input box confirms auto and bypass, in each of its forms', () => {
  assert.equal(screenMode(screen(BYPASS)), 'bypassPermissions')
  assert.equal(screenMode(screen('  ⏵⏵ bypass permissions on · 1 shell · ↓ to manage')), 'bypassPermissions')
  assert.equal(screenMode(screen(AUTO)), 'auto')
  assert.equal(screenMode(screen('  ⏵⏵ bypass permissions on')), 'bypassPermissions', 'the mode alone')
  assert.equal(screenMode(screen(`  ⏵⏵ auto mode on${' '.repeat(49)}/rc`)), 'auto', 'the remote-control mark on the same line')
  const agents = `${' '.repeat(75)}/rc\n\n  ● main\n  ◯ code-reviewer  Revisar el cambio      4s · ↓ 16.6k tokens`
  assert.equal(screenMode(screen(`${BYPASS} · esc to interrupt · ↓ to man…\n${agents}`)), 'bypassPermissions')
  assert.equal(screenMode(screen(AUTO, { typed: '❯ una línea\n  y otra' })), 'auto')
})

test('any doubt confirms nothing', () => {
  for (const s of [
    undefined, '', BYPASS,
    screen('  ⏵⏵ accept edits on (shift+tab to cycle)'), screen('  ⏸ plan mode on (shift+tab to cycle)'), screen('  ⏸ manual mode on'), screen('  ⏸ manual mode on (shift+tab to cycle)'), screen('  ? for shortcuts'),
    screen('  ⏵⏵ bypass permissions only (shift+tab to cycle)'), screen(`x ${BYPASS}`), screen(`${BYPASS}\n${AUTO}`),
    screen('  ⏵⏵ bypass permissions on (0 done, 1 pending)'), // a task name painted by the status line
    screen('  ⏵⏵ bypass permissions on · tarea (0 done, 1 pending)'), screen('  ⏵⏵ auto mode on · 1 shell · tarea'),
    screen('  ⏵⏵ auto mode on · esc to interrupt (0 done, 1 pending)'), screen('  ⏵⏵ auto mode on · tarea…'), screen('  ⏵⏵ auto mode on (shift+tab'),
    screen(`${BYPASS}\n  ● main\n$ claude`), screen(`${BYPASS}\n  ● main ${AUTO}`), screen(`${BYPASS}\n  otro texto`),
    screen(`${BYPASS}\n$ claude`), // the box a dead process left behind
    screen('', { above: `${BYPASS}\n${AUTO}` }), // quoted in the conversation
    screen('', { typed: `❯ hola\n${BYPASS}` }), // typed in the box
    [RULE, ' Do you want to proceed?', ' ❯ 1. Yes', ' Esc to cancel'].join('\n'), // a dialog
    [NAMED, ' Do you want to proceed?', RULE, BYPASS].join('\n'), // no input box between the rules
  ]) assert.equal(screenMode(s), undefined, String(s))
})

test('the run gate: a mode seen on screen runs only what the hub marks as the same person; a hook reading is as before', () => {
  const from = same_person => ({ run: 1, gate: 'auto', from: { address: 'luis/uno/a', same_person } })
  const seen = { mode: 'auto', fresh: true, source: 'screen' }
  assert.equal(shouldInject({ delivery: from(true), mode: seen }), true)
  for (const said of [false, undefined, null, 1, 'true']) assert.equal(shouldInject({ delivery: from(said), mode: seen }), false, String(said))
  assert.equal(shouldInject({ delivery: { run: 1, gate: 'auto' }, mode: seen }), false, 'no sender')
  assert.equal(shouldInject({ delivery: { ...from(true), run: 0 }, mode: seen }), false)
  assert.equal(shouldInject({ delivery: from(false), mode: { mode: 'auto', fresh: true } }), true)
  assert.equal(shouldInject({ delivery: { ...from(false), gate: 'accepted' }, mode: seen }), true)
})

const engine = ({ samples = [], lastStopAt = 1_000, pane = '%4' } = {}) => ({
  state: { get: async ({ key }) => ({ value: { modeSamples: samples, lastStopAt }[key] }) },
  clock: { now: async () => 5_000 },
  env: { get: async name => ({ TMUX_PANE: pane, SIELAY_LINK_SCREEN_MODE: '1' })[name] },
})
const shows = (text, calls = []) => ({ ownPid: async () => 77, ownScreen: async (...args) => { calls.push(args); return text } })
const LAUNCHED = [{ mode: 'auto', at: 1_000, event: 'SessionStart' }]

test('readMode: the screen confirms a launch in auto, idle and marked as such', async () => {
  const calls = []
  assert.deepEqual(await readMode(engine({ samples: LAUNCHED }), shows(screen(AUTO), calls)), { mode: 'auto', fresh: true, state: 'idle', ageMs: 0, source: 'screen' })
  assert.deepEqual(calls, [['%4', 77]])
})

test('readMode: off by default, the screen is never read', async () => {
  for (const on of [undefined, '', '0', 'true']) {
    const calls = []
    const $ = engine({ samples: LAUNCHED })
    $.env.get = async name => ({ TMUX_PANE: '%4', SIELAY_LINK_SCREEN_MODE: on })[name]
    const r = await readMode($, shows(screen(AUTO), calls))
    assert.deepEqual([r.fresh, r.source, calls.length], [false, undefined, 0])
  }
})

test('readMode: no adapter, no pane or an unclear screen leave the reading not fresh; a fresh one reads no screen', async () => {
  const $ = engine({ samples: LAUNCHED })
  for (const r of [await readMode($), await readMode($, shows(undefined)), await readMode($, shows('hola')), await readMode(engine({ samples: LAUNCHED, pane: '' }), shows(screen(AUTO)))]) {
    assert.equal(r.fresh, false)
    assert.equal(r.source, undefined)
  }
  const calls = []
  const hook = await readMode(engine({ samples: [{ mode: 'auto', at: 900, event: 'Stop' }] }), shows(screen(BYPASS), calls))
  assert.deepEqual([hook.mode, hook.fresh, hook.source, calls.length], ['auto', true, undefined, 0])
})

const adapter = ({ tty = '/dev/pts/3\n', ps = 'pts/3 77 77\n', psExit = 0 } = {}) => {
  const calls = []
  const run = async argv => {
    calls.push(argv)
    if (argv[0] === 'ps') return { exitCode: psExit, stdout: ps, stderr: '' }
    return { exitCode: 0, stdout: argv[1] === 'capture-pane' ? 'pantalla' : tty, stderr: '' }
  }
  return { calls, a: createDeliveryAdapter({ process: { run }, prompt: { submit: async () => {} } }, { helperPath: '/x' }) }
}

test('ownScreen reads the pane only when this process is the foreground one of its terminal', async () => {
  const own = adapter()
  assert.equal(await own.a.ownScreen('%4', 77), 'pantalla')
  assert.deepEqual(own.calls.at(-1), ['tmux', 'capture-pane', '-p', '-t', '%4'])
  for (const other of [{ tty: '/dev/pts/9\n' }, { ps: 'pts/3 77 50\n' }, { ps: '? 77 -1\n' }, { ps: '' }, { psExit: 1 }]) {
    const { a, calls } = adapter(other)
    assert.equal(await a.ownScreen('%4', 77), undefined)
    assert.ok(!calls.some(c => c[1] === 'capture-pane'))
  }
  const none = adapter()
  for (const [pane, pid] of [[undefined, 77], ['otra', 77], ['%4', undefined]]) assert.equal(await none.a.ownScreen(pane, pid), undefined)
  assert.equal(none.calls.length, 0)
})

test('one poll: the same person runs, another person waits in the strip', async () => {
  const m = new Map()
  const injected = []
  let strip = []
  const h = createInboundHandler({
    store: { get: async k => m.get(k), set: async (k, v) => void m.set(k, v) },
    adapter: { inject: async text => void injected.push(text) },
    readMode: async () => ({ mode: 'auto', fresh: true, source: 'screen' }),
    onStrip: async items => void (strip = items),
  })
  const msg = (id, address, same_person) => ({ id, conversation_id: `c-${id}`, turn: 1, max_turns: 10, from: { address, same_person }, body: 'hola', run: 1, gate: 'auto' })
  const acks = await h.handlePoll('inst', { session: { address: 'ana/dos/b' }, messages: [msg('m1', 'ana/uno/a', true), msg('m2', 'luis/uno/a', false), msg('m3', 'ana/uno/a')], strip: [] })
  // What runs is acked once its write went in, after the poll is read: so after the strip's.
  assert.deepEqual(acks, [{ id: 'm2', outcome: 'shown' }, { id: 'm3', outcome: 'shown' }, { id: 'm1', outcome: 'injected' }])
  assert.equal(injected.length, 1)
  assert.deepEqual(strip.map(d => d.id), ['m2', 'm3'], 'm3: a hub that does not say whose it is')
})
