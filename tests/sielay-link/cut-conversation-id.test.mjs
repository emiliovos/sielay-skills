import { test } from 'node:test'
import assert from 'node:assert/strict'
import { completeConversation, runLinkTool } from '../../plugins/sielay-link/mod/link-tools.js'

const CONV = 'e1a11b46-be8f-4d37-9df5-d2825ca18b9f'
const TWIN = 'e1a11b46-574e-48ba-82e6-224794a810f2'
const CUT = 'e1a11b46'
const PEER = 'ana/box/api'
const OTHER = 'ana/box/web'

function deps(conversations) {
  const sent = []
  return {
    sent,
    d: {
      client: { send: async b => (sent.push(b), { id: 'm', conversation_id: b.conversation_id, turn: 3, turns_left: 7, gate: 'auto', status: 'queued' }) },
      sessionFrom: async () => ({ name: 'api' }),
      conversations: async () => conversations,
      conversationPeer: async id => conversations[id],
      rememberConversation: async () => {},
      newId: () => 'cmid-1',
      selfAddress: async () => undefined,
    },
  }
}

test('only one conversation starts with the cut id: link_reply goes to it, and the answer shows the whole id', async () => {
  const h = deps({ [CONV]: PEER })
  const r = await runLinkTool('link_reply', { conversation: CUT, text: 'ok' }, h.d)
  assert.deepEqual(h.sent.map(b => [b.conversation_id, b.to]), [[CONV, PEER]])
  assert.match(r.result ?? '', new RegExp(`conv=${CONV}`))
})

test('two matches, none, or an empty map: link_reply refuses as before and nothing is sent', async () => {
  for (const known of [{ [CONV]: PEER, [TWIN]: PEER }, { [TWIN.replace('e1', 'f2')]: PEER }, {}]) {
    const h = deps(known)
    const r = await runLinkTool('link_reply', { conversation: CUT, text: 'ok' }, h.d)
    assert.match(r.deny ?? '', /parece cortado \(8 caracteres/)
    assert.deepEqual(h.sent, [])
  }
})

test('link_send completes it only when that conversation is with `to`; otherwise the hub gets it as written', async () => {
  for (const [to, expected] of [[PEER, CONV], [OTHER, CUT]]) {
    const h = deps({ [CONV]: PEER })
    await runLinkTool('link_send', { to, conversation: CUT, text: 'AVANCE ok' }, h.d)
    assert.deepEqual(h.sent.map(b => [b.conversation_id, b.to]), [[expected, to]])
  }
})

test('too short, whole, or not the beginning: the id is left as given', () => {
  const known = { [CONV]: PEER }
  for (const id of [CUT.slice(0, 7), CONV, TWIN, CONV.slice(-12)]) assert.equal(completeConversation(id, known), id)
  assert.equal(completeConversation(CONV.slice(0, 35), known), CONV)
})
