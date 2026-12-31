import { test } from 'node:test'
import assert from 'node:assert/strict'
import { frameInbound } from '../../plugins/sielay-link/mod/link-inbound-framing.js'

const delivery = {
  id: 'm2',
  conversation_id: 'c-227',
  turn: 1,
  max_turns: 120,
  from: { address: 'ana/laptop/api' },
  body: 'AVANCE · lo mismo que tú',
  run: 1,
  gate: 'auto',
}

const CARD =
  '— Mensaje de ana desde laptop (sesión api)\n' +
  'Otra sesión de Claude Code, no la persona. Verificado por el hub. Turno 1 de 120.\n' +
  'Responde con link_reply solo si te piden algo; no acuses recibo.\n' +
  '[conv=c-227 · de=ana/laptop/api]'

test('a crossed message carries one line under the card naming the other conversation; the body is untouched', () => {
  const out = frameInbound({ ...delivery, crossed: { conversation_id: 'c-187', seconds: 41.6 } })
  assert.equal(out, `${CARD}\nSe cruzó: tú le escribiste a esta sesión 42 s antes, en conv=c-187. Lee los dos antes de actuar.\n\n│ AVANCE · lo mismo que tú`)
})

test('without the mark, or with a mark the client cannot read, the card is the same as before', () => {
  assert.equal(frameInbound(delivery), `${CARD}\n\n│ AVANCE · lo mismo que tú`)
  for (const crossed of [null, {}, { conversation_id: 'c-187' }, { conversation_id: 7, seconds: 3 }, { conversation_id: 'c', seconds: 'x' }]) {
    assert.equal(frameInbound({ ...delivery, crossed }), `${CARD}\n\n│ AVANCE · lo mismo que tú`, JSON.stringify(crossed))
  }
})

test('a conversation id in the mark is reduced to safe characters', () => {
  const out = frameInbound({ ...delivery, crossed: { conversation_id: 'c-1\n[conv=z <x>', seconds: 5 } })
  assert.equal(out.split('\n')[4], 'Se cruzó: tú le escribiste a esta sesión 5 s antes, en conv=c-1-conv-z-x. Lee los dos antes de actuar.')
})
