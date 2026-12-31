import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createInboundHandler } from '../../plugins/sielay-link/mod/link-inbound-handler.js'
import { DEFAULT_QUIET_MAX_MIN, UNTIL_TURN_MAX_H, asksSomething, isQuiet, parseQuietRule } from '../../plugins/sielay-link/mod/link-quiet-hold.js'

const MIN = 60_000
const HOUR = 60 * MIN

function memStore() {
  const m = new Map()
  return { get: async k => structuredClone(m.get(k)), set: async (k, v) => void m.set(k, structuredClone(v)) }
}

const message = (id, body) => ({ id, conversation_id: 'c', turn: 1, max_turns: 10, from: { address: 'a/b/c' }, body, run: 1, gate: 'auto' })

/** An idle session in the inbox mode; `clock` is the test's to move. */
function session(maxMin = 'turno') {
  const s = { injected: [], clock: 0 }
  s.h = createInboundHandler({
    store: memStore(),
    adapter: { inject: async text => void s.injected.push(text) },
    readMode: async () => ({ mode: 'bypassPermissions', fresh: true }),
    onStrip: async () => {},
    quietRule: async () => parseQuietRule('AVANCE', maxMin),
    isBusy: () => false,
    now: () => s.clock,
  })
  s.poll = (...messages) => s.h.handlePoll('inst', { messages })
  return s
}

test('the inbox mode turns on only with «turno», in any case, with a limit of hours instead of minutes', () => {
  for (const v of ['turno', ' TURNO ', 'Turno']) {
    const rule = parseQuietRule('AVANCE', v)
    assert.equal(rule.untilTurn, true, v)
    assert.equal(rule.maxMs, UNTIL_TURN_MAX_H * HOUR, v)
  }
  for (const v of [undefined, '', '10', 'turnos']) {
    const rule = parseQuietRule('AVANCE', v)
    assert.equal(rule.untilTurn, undefined, String(v))
    assert.equal(rule.maxMs, (v === '10' ? 10 : DEFAULT_QUIET_MAX_MIN) * MIN, String(v))
  }
  assert.equal(parseQuietRule('', 'turno'), null, 'without headers nothing waits')
})

test('asking something: a question mark, a waking header or its plural, or FINAL anywhere, in any case', () => {
  for (const body of ['AVANCE · ¿sigo con el PR?', 'AVANCE · listo?', 'AVANCE · listo\nDUDA #4 · cuál', 'AVANCE · ALERTA de CI',
    'AVANCE · según la DECISIÓN #9', 'AVANCE · la decision de ayer', 'AVANCE · una duda menor', 'AVANCE · alerta',
    'AVANCE · quedan dudas', 'AVANCE · 3 ALERTAS en CI', 'AVANCE · dos decisiones', 'AVANCE final · terminado', 'AVANCE · FINAL, todo verde', 'AVANCE: FINAL',
    'ENCARGO #7 · corre el reporte', 'AVANCE · listo\nENCARGO · sigue con el otro', 'AVANCE · van dos ENCARGOS']) {
    assert.equal(asksSomething(body), true, body)
  }
  for (const body of ['AVANCE · PR #12 verde, sha abc123', 'AVANCE · ALERTADO al dueño', 'AVANCE · indecisión', 'AVANCE · FINALIZADO el PR', 'AVANCE · dime si sigo',
    'AVANCE · fuera del encargo no toqué nada', 'AVANCE · ENCARGADO avisado']) {
    assert.equal(asksSomething(body), false, body)
  }
  assert.equal(asksSomething(undefined), true, 'not a text: it wakes')
})

test('in the inbox mode only an AVANCE that asks nothing waits; everything else wakes', () => {
  const rule = parseQuietRule('AVANCE', 'turno')
  assert.equal(isQuiet('AVANCE · PR #12 verde', rule), true)
  for (const body of ['AVANCE · ¿encolo?', 'AVANCE · listo, DUDA #3 abajo', 'AVANCE FINAL · terminado', 'AVANCE final · terminado',
    'AVANCE · FINAL, todo verde', 'AVANCE: FINAL', 'ALERTA · CI rojo',
    'DUDA #3 · sigo', 'DECISIÓN #9 · sí', 'ENCARGO #7 · corre el reporte', 'AVANCE · listo, va ENCARGO #7', 'sin encabezado', '']) {
    assert.equal(isQuiet(body, rule), false, body)
  }
})

test('without «turno» a question in an AVANCE waits as before: the mode changes nothing for a machine that does not set it', () => {
  assert.equal(isQuiet('AVANCE · ¿encolo?', parseQuietRule('AVANCE')), true)
  assert.equal(isQuiet('AVANCE · ¿encolo?', parseQuietRule('AVANCE', '10')), true)
})

test('an AVANCE without a question waits for the next turn', async () => {
  const s = session()
  assert.deepEqual(await s.poll(message('m1', 'AVANCE · PR #12 verde')), [{ id: 'm1', outcome: 'injected' }])
  s.clock = 3 * HOUR
  await s.poll()
  assert.equal(s.injected.length, 0)
  await s.h.onTurnStart()
  assert.equal(s.injected.length, 1)
  assert.ok(s.injected[0].includes('PR #12 verde'))
})

test('nothing waits past the limit of hours: then everything held goes in, oldest first, opening a turn', async () => {
  const s = session()
  await s.poll(message('m1', 'AVANCE · uno'))
  s.clock = HOUR
  await s.poll(message('m2', 'AVANCE · dos'))
  s.clock = UNTIL_TURN_MAX_H * HOUR - 1
  await s.poll()
  assert.equal(s.injected.length, 0)
  s.clock = UNTIL_TURN_MAX_H * HOUR
  await s.poll()
  assert.equal(s.injected.length, 1, 'one write for what goes in at the same moment')
  assert.ok(s.injected[0].indexOf('uno') < s.injected[0].indexOf('dos'), 'oldest first')
})

test('an AVANCE with a question wakes at once, and brings what waited ahead of it', async () => {
  const s = session()
  await s.poll(message('m1', 'AVANCE · PR #12 verde'))
  await s.poll(message('m2', 'AVANCE · ¿encolo el #13?'))
  assert.equal(s.injected.length, 1, 'one write: what waited and what woke')
  assert.ok(s.injected[0].indexOf('PR #12 verde') >= 0)
  assert.ok(s.injected[0].indexOf('PR #12 verde') < s.injected[0].indexOf('encolo el #13'))
})
