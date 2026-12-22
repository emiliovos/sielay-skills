import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runLinkTool } from '../../plugins/sielay-link/mod/link-tools.js'
import { HubError } from '../../plugins/sielay-link/mod/link-hub-client.js'
import { LINK_TOOL_SPECS } from '../../plugins/sielay-link/mod/link-tool-specs.js'

// After a /clear, $.state is empty: the session no longer holds the conversation's peer.
const SELF = 'emilio/vps/api'
const CONV = 'e1a11b46-be8f-4d37-9df5-d2825ca18b9f'
const FOREIGN = '3f6b8159-574e-48ba-82e6-224794a810f2'

/** A hub with the real rule (link-session-send.js): sender and `to` must be the conversation's two members. */
function hub() {
  const members = { [CONV]: [SELF, 'emilio/vps/coordinador'], [FOREIGN]: ['eva/box/web', 'juan/box/otro'] }
  const sent = []
  return {
    sent,
    client: {
      send: async b => {
        const pair = members[b.conversation_id]
        if (!pair || ![SELF, b.to].every(a => pair.includes(a))) {
          throw new HubError('http', 'hub answered 422', { status: 422, code: 'invalid', field: 'conversation_id' })
        }
        sent.push(b)
        return { id: 'm', conversation_id: b.conversation_id, turn: 3, turns_left: 7, gate: 'auto', status: 'queued' }
      },
    },
  }
}

const cleared = (client, remembered = []) => ({
  client,
  sessionFrom: async () => ({ name: 'api' }),
  conversationPeer: async () => undefined,
  rememberConversation: async (id, a) => void remembered.push([id, a]),
  newId: () => 'id',
  selfAddress: async () => SELF,
})

test('tras un /clear, link_reply sin to se niega diciendo qué hacer y no llega al hub', async () => {
  const h = hub()
  const r = await runLinkTool('link_reply', { conversation: CONV, text: 'ok' }, cleared(h.client))
  assert.match(r.deny ?? '', /\/clear.*link_reply con to = la dirección.*link_peers.*El hub comprueba/)
  assert.equal(h.sent.length, 0)
})

test('un id cortado se nombra como cortado, con cuántos caracteres trae', async () => {
  const h = hub()
  const r = await runLinkTool('link_reply', { conversation: 'e1a11b46', text: 'ok' }, cleared(h.client))
  assert.match(r.deny ?? '', /parece cortado \(8 caracteres; el completo tiene 36\)/)
  assert.equal(h.sent.length, 0)
})

test('tras un /clear, link_reply con to entra en la misma conversación y la vuelve a guardar', async () => {
  const h = hub()
  const remembered = []
  const r = await runLinkTool('link_reply', { conversation: CONV, to: 'emilio/vps/coordinador', text: 'ok' }, cleared(h.client, remembered))
  assert.equal(r.deny, undefined)
  assert.deepEqual([h.sent[0].to, h.sent[0].conversation_id], ['emilio/vps/coordinador', CONV])
  assert.deepEqual(remembered, [[CONV, 'emilio/vps/coordinador']])
})

test('una conversación ajena sigue negada por el hub aunque se pase to', async () => {
  const h = hub()
  const remembered = []
  for (const to of ['eva/box/web', 'juan/box/otro']) {
    const r = await runLinkTool('link_reply', { conversation: FOREIGN, to, text: 'me meto' }, cleared(h.client, remembered))
    assert.match(r.deny ?? '', /no es de esta sesión/, to)
  }
  assert.equal(h.sent.length, 0)
  assert.deepEqual(remembered, [])
})

test('un to que no es dirección se niega antes del hub', async () => {
  const h = hub()
  const r = await runLinkTool('link_reply', { conversation: CONV, to: 'coordinador', text: 'ok' }, cleared(h.client))
  assert.match(r.deny ?? '', /persona\/máquina\/sesión/)
  assert.equal(h.sent.length, 0)
})

test('la descripción de link_reply dice que tras un /clear va to', () => {
  const spec = LINK_TOOL_SPECS.find(s => s.name === 'link_reply')
  assert.match(spec.description, /\/clear.*`to`/)
  assert.equal(spec.inputSchema.properties.to.type, 'string')
  assert.deepEqual(spec.inputSchema.required, ['conversation', 'text'])
})
