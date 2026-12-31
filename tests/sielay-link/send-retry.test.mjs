import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runLinkTool } from '../../plugins/sielay-link/mod/link-tools.js'
import { HubError } from '../../plugins/sielay-link/mod/link-hub-client.js'
import { SEND_ATTEMPTS, isRetriableSendError } from '../../plugins/sielay-link/mod/link-send-retry.js'

// A send whose answer is lost on the way (hub unreachable, a gateway 502/503/504) goes again with the
// same client_msg_id: the hub returns the row it already stored, so the message is never doubled.
const CONV = 'e1b2c3d4-1111-4222-8333-444455556666'
const PEER = 'marina/vps/coordinador'
const ANSWER = { id: 'm', conversation_id: CONV, turn: 3, turns_left: 7, gate: 'auto', status: 'queued' }

const gateway = status => new HubError('http', `hub answered ${status}`, { status })
const network = () => new HubError('network', 'hub unreachable: ECONNRESET')

function deps(failures, answer = ANSWER) {
  const sent = []
  const waits = []
  let ids = 0
  return {
    sent,
    waits,
    d: {
      client: {
        send: async b => {
          sent.push(structuredClone(b))
          const failure = failures.shift()
          if (failure) throw failure
          return typeof answer === 'function' ? answer(b) : answer
        },
      },
      sessionFrom: async () => ({ name: 'api' }),
      conversationPeer: async () => PEER,
      rememberConversation: async () => {},
      newId: () => `cmid-${++ids}`,
      selfAddress: async () => undefined,
      sleep: async ms => void waits.push(ms),
      random: () => 0.5,
    },
  }
}

for (const [label, failure] of [['network', network], ['502', () => gateway(502)], ['503', () => new HubError('paused', 'hub paused', { status: 503 })], ['504', () => gateway(504)]]) {
  test(`a send lost by ${label} goes again with the same client_msg_id and reports the hub's answer`, async () => {
    const h = deps([failure()])
    const r = await runLinkTool('link_send', { to: PEER, text: 'AVANCE\nhola' }, h.d)
    assert.equal(h.sent.length, 2)
    assert.equal(h.sent[0].client_msg_id, 'cmid-1')
    assert.deepEqual(h.sent[1], h.sent[0])
    assert.match(r.result ?? '', /^Enviado a marina\/vps\/coordinador/)
  })
}

test('link_reply is retried the same way', async () => {
  const h = deps([gateway(502)])
  const r = await runLinkTool('link_reply', { conversation: CONV, text: 'ok' }, h.d)
  assert.equal(h.sent.length, 2)
  assert.deepEqual(h.sent[1], h.sent[0])
  assert.match(r.result ?? '', /^Enviado a /)
})

test('the tries stop at the cap, with a growing wait, and the last error is what the session sees', async () => {
  const h = deps(Array.from({ length: SEND_ATTEMPTS + 2 }, () => gateway(502)))
  const r = await runLinkTool('link_send', { to: PEER, text: 'AVANCE\nhola' }, h.d)
  assert.equal(h.sent.length, SEND_ATTEMPTS)
  assert.equal(new Set(h.sent.map(b => b.client_msg_id)).size, 1)
  assert.equal(h.waits.length, SEND_ATTEMPTS - 1)
  assert.ok(h.waits[1] > h.waits[0], `waits ${h.waits}`)
  assert.ok(r.deny, 'the failure is reported')
})

test('the wait varies with the random draw', async () => {
  const low = deps([gateway(502)])
  low.d.random = () => 0
  await runLinkTool('link_send', { to: PEER, text: 'AVANCE\nhola' }, low.d)
  const high = deps([gateway(502)])
  high.d.random = () => 0.999
  await runLinkTool('link_send', { to: PEER, text: 'AVANCE\nhola' }, high.d)
  assert.ok(high.waits[0] > low.waits[0], `${low.waits[0]} < ${high.waits[0]}`)
})

test('a refusal, a rate limit or a rejected token is the hub speaking: one try only', async () => {
  for (const err of [
    new HubError('http', 'hub answered 422', { status: 422, code: 'invalid', field: 'to' }),
    new HubError('rate_limited', 'hub rate limit', { status: 429, retryAfterMs: 1000 }),
    new HubError('unauthorized', 'link token rejected', { status: 401 }),
    new HubError('http', 'hub answered 500', { status: 500 }),
  ]) {
    const h = deps([err])
    await runLinkTool('link_send', { to: PEER, text: 'AVANCE\nhola' }, h.d)
    assert.equal(h.sent.length, 1, `status ${err.status}`)
    assert.equal(h.waits.length, 0)
    assert.equal(isRetriableSendError(err), false)
  }
})

test('several recipients: the retry repeats the same id, so the hub keeps each message once', async () => {
  const other = 'marina/vps/sielay-7'
  const h = deps([network()], b => ({ results: b.to.map(to => ({ ok: true, to, conversation_id: CONV, turn: 1, turns_left: 9, gate: 'auto' })) }))
  const r = await runLinkTool('link_send', { to: [PEER, other], text: 'AVANCE\nhola' }, h.d)
  assert.equal(h.sent.length, 2)
  assert.deepEqual(h.sent[1], h.sent[0])
  assert.ok(r.result)
})
