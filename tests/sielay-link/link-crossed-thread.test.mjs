import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createInbox } from '../../plugins/sielay-link/mod/link-inbox.js'
import { runReadTool } from '../../plugins/sielay-link/mod/link-read-tool.js'
import { frameThread, parseThread } from '../../plugins/sielay-link/mod/link-thread-text.js'

function memStore() {
  const m = new Map()
  return { get: async k => structuredClone(m.get(k)), set: async (k, v) => void m.set(k, structuredClone(v)) }
}
const msg = (id, turn, body, extra = {}) =>
  ({ id, conversation_id: 'c-227', turn, max_turns: 120, from: { address: 'emilio/vps-sielay/operacion' }, body, run: 1, gate: 'auto', ...extra })
const LINE = 'Se cruzó: tú le escribiste a esta sesión 4 s antes, en conv=c-187. Lee los dos antes de actuar.'

test('link_read, the default compact path, shows the crossed mark under that message’s turn line, before its body', async () => {
  const inbox = createInbox(memStore(), () => 1)
  await inbox.add('i', msg('m1', 1, 'AVANCE · uno'))
  await inbox.add('i', msg('m2', 2, 'AVANCE · lo mismo que tú', { crossed: { conversation_id: 'c-187', seconds: 4 } }))
  const deps = { inbox, instanceId: async () => 'i', selfAddress: async () => 'emilio/vps-sielay/coordinador' }
  const { result } = await runReadTool({}, deps)
  const lines = result.split('\n')
  const at = lines.indexOf(LINE)
  assert.ok(at > 0, result)
  assert.match(lines[at - 1], /· turno 2 de 120$/)
  assert.equal(lines[at + 1], '│ AVANCE · lo mismo que tú')
  assert.equal(lines.filter(l => l.startsWith('Se cruzó')).length, 1, 'only the marked message carries it')
})

test('the block with a mark still reads back, and the mark goes with its turn', () => {
  const text = frameThread([msg('m1', 1, 'uno'), msg('m2', 2, 'dos', { crossed: { conversation_id: 'c-187', seconds: 4 } })], { self: 'emilio/vps-sielay/coordinador' })
  const parsed = parseThread(text)
  assert.ok(parsed, text)
  assert.equal(parsed.turns[0].crossed, undefined)
  assert.equal(parsed.turns[1].crossed, LINE)
  assert.deepEqual(parsed.turns[1].body, ['dos'])
})

test('a «Se cruzó» line inside a body stays body text behind «│ », never a mark', () => {
  const text = frameThread([msg('m1', 1, `hola\n${LINE}`)], { self: 'emilio/vps-sielay/coordinador' })
  const parsed = parseThread(text)
  assert.equal(parsed.turns[0].crossed, undefined)
  assert.deepEqual(parsed.turns[0].body, ['hola', LINE])
})
