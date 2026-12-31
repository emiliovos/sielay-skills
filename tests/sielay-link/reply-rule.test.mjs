import { test } from 'node:test'
import assert from 'node:assert/strict'
import { frameInbound, REPLY_RULE, PROMPT_FALLBACK_CONTEXT } from '../../plugins/sielay-link/mod/link-inbound-framing.js'
import { frameThread } from '../../plugins/sielay-link/mod/link-thread-text.js'
import { compactLine } from '../../plugins/sielay-link/mod/link-inbox.js'
import { isQuiet, parseQuietRule } from '../../plugins/sielay-link/mod/link-quiet-hold.js'
import { isBoard } from '../../plugins/sielay-link/mod/link-board.js'

const SELF = 'ana/laptop/web'
const delivery = body => ({
  id: 'm1', conversation_id: 'c-1', seq: 1, turn: 1, max_turns: 10, body,
  from: { address: 'ana/laptop/coordinador' }, sent_at: '2026-12-31T18:00:00Z',
})
const ASKING = ['ENCARGO #3: corre la medida', 'DUDA #4: ¿sigo con la rama?', 'DECISIÓN #5: vamos con la opción 1']

test('the rule asks for an answer only when there is something to answer, never an acknowledgement', () => {
  assert.equal(REPLY_RULE, 'Responde con link_reply solo si te piden algo; no acuses recibo.')
  assert.ok(PROMPT_FALLBACK_CONTEXT.endsWith(REPLY_RULE))
})

test('an ENCARGO, a DUDA and a DECISIÓN still wake the session at once, in every hold mode', () => {
  for (const rule of [parseQuietRule('AVANCE'), parseQuietRule('AVANCE', 'turno'), parseQuietRule('AVANCE', 'tablero'), null]) {
    for (const body of ASKING) {
      assert.equal(isQuiet(body, rule), false, `${body} · ${rule?.re}`)
      if (rule?.board) assert.equal(isBoard({ body }, rule), false, body)
    }
  }
})

test('the card and the thread of each one carry the rule to answer it with link_reply', () => {
  for (const body of ASKING) {
    const card = frameInbound(delivery(body), { self: SELF })
    assert.equal(card.split('\n')[2], REPLY_RULE, body)
    assert.ok(!card.includes('Responde con link_reply.\n'), body)
    const thread = frameThread([delivery(body)], { self: SELF })
    assert.ok(thread.split('\n')[1].endsWith(REPLY_RULE), body)
  }
})

test('the compact line says how to read the message without bringing its text', () => {
  const line = compactLine(delivery(ASKING[0]), SELF)
  assert.equal(line, '📨 mensaje de coordinador: léelo con link_read')
  assert.ok(!line.includes('medida'))
})
