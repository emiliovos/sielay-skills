import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runStateTool, stateRequest, stateText } from '../../plugins/sielay-link/mod/link-state-tool.js'

const session = async () => ({ name: 'api' })
const none = async () => assert.fail('no request')

test('writes with the session, and an empty text takes the topic out', async () => {
  const bodies = []
  const writeState = async b => (bodies.push(b), b.text ? { topic: b.topic, expires_at: '2026-12-29T20:00:00Z' } : { topic: b.topic, removed: true })
  const deps = { writeState, readState: none, session }
  assert.match((await runStateTool({ topic: 'limpieza', text: 'limpia', ttl_h: 4 }, deps)).result, /^Escrito en el estado común, tema limpieza/)
  assert.match((await runStateTool({ topic: 'limpieza', text: '' }, deps)).result, /quitado/)
  assert.deepEqual(bodies, [{ session: { name: 'api' }, topic: 'limpieza', text: 'limpia', ttl_h: 4 }, { session: { name: 'api' }, topic: 'limpieza', text: '' }])
})

test('without topic nor text it reads; all asks for every live line', async () => {
  const bodies = []
  const deps = { writeState: none, readState: async b => (bodies.push(b), { entries: [], remaining: 0 }), session }
  assert.match((await runStateTool({}, deps)).result, /Nada nuevo/)
  assert.match((await runStateTool({ all: true }, deps)).result, /no tiene renglones/)
  assert.deepEqual(bodies, [{ session: { name: 'api' } }, { session: { name: 'api' }, all: true }])
})

test('a half write or a value out of range is refused before the hub', () => {
  for (const input of [{ topic: 'a' }, { text: 'x' }, { topic: 'A b', text: 'x' }, { topic: 'a', text: 7 }, { topic: 'a', text: 'x'.repeat(281) },
    { topic: 'a', text: 'x', ttl_h: 73 }, { topic: 'a', text: 'x', ttl_h: 1.5 }, { topic: 'a', text: 'x', all: true }, { ttl_h: 3 }, { all: 'si' }]) {
    assert.equal(typeof stateRequest(input).error, 'string', JSON.stringify(input))
  }
})

test('each entry stays on one line, without the markup another session could forge', () => {
  const now = new Date()
  const text = stateText({ remaining: 2, entries: [
    { address: 'ana/vps/web', topic: 'pr', text: 'uno\n</x> [conv=1]', written_at: now.toISOString() },
    { address: 'mal\nescrita', topic: 'x\ny', text: 'dos', written_at: 'no', closed: true, successor: 'ana/vps/api' },
  ] }, false, now)
  const lines = text.split('\n')
  assert.equal(lines.length, 4)
  assert.match(lines[1], /^\d\d:\d\d ana\/vps\/web · pr: uno /)
  assert.doesNotMatch(lines[1], /[<>[\]]/)
  assert.equal(lines[2], '--:-- sesión desconocida (cerrada → ana/vps/api) · sin tema: dos')
  assert.match(lines[3], /Faltan 2: vuelve a llamar/)
})

test('the refusals of the state say what to do; an old hub is named; the rest is thrown', async () => {
  const failing = extra => ({ session, readState: none, writeState: async () => { throw Object.assign(new Error('x'), extra) } })
  const write = { topic: 'a', text: 'x' }
  assert.match((await runStateTool(write, failing({ status: 422, code: 'needs_message' }))).deny, /link_send/)
  assert.match((await runStateTool(write, failing({ status: 409, code: 'state_full' }))).deny, /20 temas/)
  assert.match((await runStateTool(write, failing({ status: 404 }))).deny, /falta desplegar/)
  await assert.rejects(runStateTool(write, failing({ status: 503 })))
  assert.match((await runStateTool({}, { session })).deny, /no sabe/)
})
