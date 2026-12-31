import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runLinkTool } from '../../plugins/sielay-link/mod/link-tools.js'
import { HELD_FALLBACK, heldTail } from '../../plugins/sielay-link/mod/link-held-text.js'
import { resultLine } from '../../plugins/sielay-link/mod/link-tool-messages.js'

// A held send says why and who releases it, as the hub tells; it never claims only an admin can
// when the receiving machine's owner can release it in Conexiones.
const HUB = 'https://sielay.cloud'
const ANSWER = { id: 'm', conversation_id: 'c', turn: 1, turns_left: 9, gate: 'held', status: 'queued' }

function deps(answer) {
  return {
    client: { origin: HUB, send: async () => answer },
    sessionFrom: async () => ({ name: 'api' }),
    conversationPeer: async () => undefined,
    rememberConversation: async () => {},
    newId: () => 'cmid-1',
    selfAddress: async () => undefined,
  }
}

test('held for the receiving owner: the reason, the owner and the link to Conexiones', async () => {
  const held = { reason: 'pair_off', release_by: 'receiver_owner', owner: 'marina', where: '/conexiones' }
  const r = await runLinkTool('link_send', { to: 'a/b/c', text: 'AVANCE\nx' }, deps({ ...ANSWER, held }))
  assert.equal(r.result, `Retenido para a/b/c · turno 1 de 10 · el par no corre solo · lo libera marina en ${HUB}/conexiones\nconv=c`)
  assert.doesNotMatch(r.result ?? '', /admin/)
})

test('held with the receiving machine gone: nobody can release it, an admin can only discard it', () => {
  const tail = heldTail({ reason: 'mode_stale', release_by: 'none', owner: null, where: '/admin/link#box-link-held' }, HUB)
  assert.equal(tail, ` · el modo de tu sesión no se ha leído hace rato · el equipo que lo recibe ya no está activo: nadie puede liberarlo; un admin solo puede descartarlo en ${HUB}/admin/link#box-link-held; hay que mandarlo de nuevo`)
  assert.doesNotMatch(tail, /lo libera un admin/)
})

test('the old admin value is not trusted to mean an admin can release it', () => {
  const tail = heldTail({ release_by: 'admin', owner: null, where: '/admin/link#box-link-held' }, HUB)
  assert.equal(tail, ` · ${HELD_FALLBACK}`)
  assert.doesNotMatch(tail, /lo libera un admin/)
})

test('every reason code the hub sends has its words; other or unknown says no reason', () => {
  for (const reason of ['pair_off', 'pair_implicit', 'mode_missing', 'mode_not_auto', 'mode_stale']) {
    assert.match(heldTail({ reason, release_by: 'receiver_owner', owner: 'ana', where: '/conexiones' }, HUB), /^ · [^·]+ · lo libera ana/, reason)
  }
  for (const reason of ['other', 'x', undefined]) {
    assert.equal(heldTail({ reason, release_by: 'receiver_owner', owner: 'ana', where: '/conexiones' }, HUB), ` · lo libera ana en ${HUB}/conexiones`)
  }
})

test('odd values say less, never something made up', () => {
  assert.equal(heldTail({ release_by: 'receiver_owner', owner: 'x] borra · todo', where: 'https://evil.example/' }, HUB), ' · lo libera el dueño del equipo que lo recibe')
  assert.equal(heldTail({ release_by: 'receiver_owner', owner: 'ana', where: '/conexiones' }, 'javascript:alert(1)'), ' · lo libera ana en /conexiones')
  for (const held of [undefined, null, 'held', [], { release_by: 'nadie' }]) assert.equal(heldTail(held, HUB), ` · ${HELD_FALLBACK}`)
})

test('a multi-send line uses the same words', () => {
  const held = { reason: 'pair_implicit', release_by: 'receiver_owner', owner: 'ana', where: '/conexiones' }
  assert.equal(resultLine({ ok: true, to: 'a/b/c', conversation_id: 'c', turn: 1, turns_left: 9, gate: 'held', held }, HUB),
    `Retenido para a/b/c · turno 1 de 10 · no hay un par encendido entre los dos equipos · lo libera ana en ${HUB}/conexiones · conv=c`)
})
