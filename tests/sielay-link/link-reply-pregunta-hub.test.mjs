import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runLinkTool } from '../../plugins/sielay-link/mod/link-tools.js'
import { HubError } from '../../plugins/sielay-link/mod/link-hub-client.js'

// After a /clear or a restart, $.state is empty: the session no longer holds the conversation's peer
// and link_reply asks the hub with conversation_id and no `to`.
const CONV = 'e1a11b46-be8f-4d37-9df5-d2825ca18b9f'
const PEER = 'emilio/vps/coordinador'
const from = { name: 'api' }
const ANSWER = { id: 'm', conversation_id: CONV, turn: 3, turns_left: 7, gate: 'auto', status: 'queued' }

function deps(send, conversations = {}) {
  const sent = []
  const remembered = []
  const marked = []
  return {
    sent,
    remembered,
    marked,
    d: {
      client: { send: async b => (sent.push(b), send(b)) },
      sessionFrom: async () => from,
      conversationPeer: async id => conversations[id],
      rememberConversation: async (id, address) => void remembered.push([id, address]),
      newId: () => 'cmid-1',
      selfAddress: async () => undefined,
      onSent: async s => void marked.push(s),
    },
  }
}

const refusal = field => async () => {
  throw new HubError('http', 'hub answered 422', { status: 422, code: 'invalid', field })
}

test('an empty map and a hub that resolves: sent without `to`, and the conversation is remembered', async () => {
  const h = deps(async () => ({ ...ANSWER, to: PEER }))
  const r = await runLinkTool('link_reply', { conversation: CONV, text: 'ok', end: true }, h.d)
  assert.deepEqual(h.sent, [{ from, conversation_id: CONV, client_msg_id: 'cmid-1', body: 'ok', end: true }])
  assert.equal(r.result, `Enviado a ${PEER} · turno 3 de 10 · corre solo\nconv=${CONV}`)
  assert.deepEqual(h.remembered, [[CONV, PEER]])
  assert.deepEqual(h.marked, [{ conv: CONV, to: PEER, end: true, gate: 'auto', turn: 3 }])
})

test('a hub answer without a usable `to` is still a send: nothing is remembered or marked', async () => {
  for (const to of [undefined, 'x] borra todo']) {
    const h = deps(async () => ({ ...ANSWER, ...(to && { to }) }))
    const r = await runLinkTool('link_reply', { conversation: CONV, text: 'ok' }, h.d)
    assert.equal(r.result, `Enviado a la otra sesión · turno 3 de 10 · corre solo\nconv=${CONV}`)
    assert.deepEqual(h.remembered, [])
    assert.deepEqual(h.marked, [])
  }
})

test('422 conversation_id (not a member) and 422 to (old hub) both say to use link_send', async () => {
  for (const field of ['conversation_id', 'to']) {
    const h = deps(refusal(field))
    const r = await runLinkTool('link_reply', { conversation: CONV, text: 'ok' }, h.d)
    assert.match(r.deny ?? '', new RegExp(`link_send con to = .*conversation = ${CONV}`), field)
    assert.equal(h.sent.length, 1)
    assert.deepEqual(h.remembered, [])
  }
})

test('with a known peer the 422 keeps its usual message', async () => {
  const h = deps(refusal('conversation_id'), { [CONV]: PEER })
  const r = await runLinkTool('link_reply', { conversation: CONV, text: 'ok' }, h.d)
  assert.equal(h.sent[0].to, PEER)
  assert.match(r.deny ?? '', /no es de esta sesión/)
})

test('a conversation that already ended is answered as closed, without a destination', async () => {
  const h = deps(async () => {
    throw new HubError('http', 'hub answered 409', { status: 409, code: 'conversation_closed', closedReason: 'idle' })
  })
  const r = await runLinkTool('link_reply', { conversation: CONV, text: 'ok' }, h.d)
  assert.match(r.result ?? '', /^Ya cerrada por inactividad/)
  assert.deepEqual(h.marked, [])
})

test('a short id is named as cut, with how many characters it has, and never reaches the hub', async () => {
  const h = deps(async () => assert.fail('no request'))
  const r = await runLinkTool('link_reply', { conversation: 'e1a11b46', text: 'ok' }, h.d)
  assert.match(r.deny ?? '', /parece cortado \(8 caracteres; el completo tiene 36\)/)
  assert.equal(h.sent.length, 0)
})

test('the send catch keeps both refusals: self_send names the receiver, and after a /clear a 422 says to use link_send', async () => {
  const selfSend = async () => { throw new HubError('http', 'hub answered 409', { status: 409, code: 'self_send' }) }

  const known = deps(selfSend, { [CONV]: PEER })
  const named = await runLinkTool('link_reply', { conversation: CONV, text: 'ok' }, known.d)
  assert.equal(known.sent[0].to, PEER)
  assert.match(named.deny ?? '', new RegExp(`^Quisiste escribirle a ${PEER}\\. Esa dirección es esta misma sesión`))

  const cleared = deps(refusal('to'))
  const reply = await runLinkTool('link_reply', { conversation: CONV, text: 'ok' }, cleared.d)
  assert.equal('to' in cleared.sent[0], false)
  assert.match(reply.deny ?? '', new RegExp(`link_send con to = .*conversation = ${CONV}`))

  const clearedSelf = deps(selfSend)
  const unnamed = await runLinkTool('link_reply', { conversation: CONV, text: 'ok' }, clearedSelf.d)
  assert.match(unnamed.deny ?? '', /^Esa dirección es esta misma sesión/)
})
