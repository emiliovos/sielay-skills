import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createInboundHandler } from '../../plugins/sielay-link/mod/link-inbound-handler.js'

function memStore() {
  const m = new Map()
  return { m, get: async k => structuredClone(m.get(k)), set: async (k, v) => void m.set(k, structuredClone(v)) }
}
const stripped = { id: 'm7', conversation_id: 'c', turn: 1, max_turns: 10, from: { address: 'a/b/c' }, body: 'hola', run: 0, gate: 'strip' }

function handler(store, inject) {
  let strip = []
  const h = createInboundHandler({ store, adapter: { inject }, readMode: async () => ({ mode: 'default', fresh: false }), onStrip: async s => void (strip = s) })
  return { h, strip: () => strip }
}

test('accepted but not delivered: kept in the store and delivered on the next poll, also after a reload', async () => {
  const store = memStore()
  let fail = true
  const injected = []
  const inject = async text => { if (fail) throw new Error('socket down'); injected.push(text) }
  const first = handler(store, inject)
  await first.h.handlePoll('inst', { messages: [], strip: [stripped] })
  const decisions = []
  const ctx = { instanceId: 'inst', decide: async d => void decisions.push(d), ack: async () => {} }
  const r = await first.h.accept('m7', ctx)
  assert.equal(r.ok, false)
  assert.deepEqual(decisions, ['accepted'])
  assert.ok(store.m.get('accepted.inst')?.m7, 'pending accepted message persisted')

  // A reloaded copy of the mod (fresh handler, same store) retries it.
  fail = false
  const second = handler(store, inject)
  const acks = await second.h.handlePoll('inst', { messages: [], strip: [] })
  assert.deepEqual(acks, [{ id: 'm7', outcome: 'injected' }])
  assert.equal(injected.length, 1)
  assert.deepEqual(store.m.get('accepted.inst'), {})
  assert.deepEqual(await second.h.handlePoll('inst', { messages: [], strip: [] }), [], 'delivered once')
})

test('a retried Accept after a failed delivery does not decide twice', async () => {
  const store = memStore()
  let fail = true
  const inject = async () => { if (fail) throw new Error('down') }
  const { h } = handler(store, inject)
  await h.handlePoll('inst', { messages: [], strip: [stripped] })
  const decisions = []
  const ctx = { instanceId: 'inst', decide: async d => void decisions.push(d), ack: async () => {} }
  await h.accept('m7', ctx)
  fail = false
  assert.deepEqual(await h.accept('m7', ctx), { ok: true })
  assert.deepEqual(decisions, ['accepted'])
})

test('accept and reject act on the exact id asked for, never on "the first"', async () => {
  const store = memStore()
  const injected = []
  const { h } = handler(store, async t => void injected.push(t))
  const other = { ...stripped, id: 'm8', body: 'otro' }
  await h.handlePoll('inst', { messages: [], strip: [stripped, other] })
  const ctx = { instanceId: 'inst', decide: async () => {}, ack: async () => {} }
  await h.accept('m8', ctx)
  assert.equal(injected.length, 1)
  assert.match(injected[0], /otro$/)
  assert.deepEqual(h.currentStrip().map(d => d.id), ['m7'])
  assert.equal((await h.accept('nope', ctx)).ok, false)
})

test('the strip keeps arrival order, so the item shown first does not change under the person', async () => {
  const { h } = handler(memStore(), async () => {})
  await h.handlePoll('inst', { messages: [], strip: [stripped] })
  await h.handlePoll('inst', { messages: [], strip: [{ ...stripped, id: 'm0', seq: 0 }, stripped] })
  assert.equal(h.currentStrip()[0].id, 'm7')
})

test('one shown here leaves the strip when the hub stops listing it, and only then', async () => {
  const { h, strip } = handler(memStore(), async () => {})
  const ids = () => strip().map(d => d.id)
  await h.handlePoll('inst', { messages: [stripped], strip: [] })
  await h.handlePoll('inst', { messages: [], strip: [] })
  assert.deepEqual(ids(), ['m7'], 'a hub that never listed it says nothing about it')
  await h.handlePoll('inst', { messages: [], strip: [stripped] })
  await h.handlePoll('inst', { messages: [stripped], strip: [] })
  assert.deepEqual(ids(), ['m7'], 'delivered again because its ack was lost')
  await h.handlePoll('inst', { messages: [] })
  assert.deepEqual(ids(), ['m7'], 'an answer without a strip')
  const full = Array.from({ length: 50 }, (_, i) => ({ ...stripped, id: `n${i}` }))
  await h.handlePoll('inst', { messages: [], strip: full })
  assert.ok(ids().includes('m7'), 'a full list leaves the older ones out')
  await h.handlePoll('inst', { messages: [], strip: [] })
  assert.deepEqual(ids(), [])
})

test('a list the hub cut to its 50 newest before sending one of them apart does not take the oldest off the strip', async () => {
  const { h, strip } = handler(memStore(), async () => {})
  await h.handlePoll('inst', { messages: [stripped], strip: [] })
  const older = Array.from({ length: 49 }, (_, i) => ({ ...stripped, id: `n${i}` }))
  await h.handlePoll('inst', { messages: [], strip: [stripped, ...older] })
  await h.handlePoll('inst', { messages: [{ ...stripped, id: 'nuevo' }], strip: older })
  assert.equal(strip().length, 51)
  assert.ok(strip().some(d => d.id === 'm7'))
})

test('deciding one that expired says so, in words', async () => {
  for (const decision of ['accept', 'reject']) {
    const { h } = handler(memStore(), async () => {})
    await h.handlePoll('inst', { messages: [], strip: [stripped] })
    const decide = async () => { throw Object.assign(new Error('hub answered 409 strip_expired'), { code: 'strip_expired' }) }
    const r = await h[decision]('m7', { instanceId: 'inst', decide, ack: async () => {} })
    assert.equal(r.ok, false)
    assert.match(r.error, /^este encargo venció: /)
    assert.doesNotMatch(r.error, /409|strip_expired/)
  }
})

test('a poll that comes back while an Accept is on its way does not take it off the strip', async () => {
  const { h, strip } = handler(memStore(), async () => { throw new Error('down') })
  await h.handlePoll('inst', { messages: [stripped], strip: [] })
  await h.handlePoll('inst', { messages: [], strip: [stripped] })
  const decide = async () => void await h.handlePoll('inst', { messages: [], strip: [] })
  assert.equal((await h.accept('m7', { instanceId: 'inst', decide, ack: async () => {} })).ok, false)
  assert.deepEqual(strip().map(d => d.id), ['m7'])
})

test('one accepted here and not delivered yet stays to be retried though the hub no longer lists it', async () => {
  const { h, strip } = handler(memStore(), async () => { throw new Error('down') })
  await h.handlePoll('inst', { messages: [stripped], strip: [] })
  await h.handlePoll('inst', { messages: [], strip: [stripped] })
  await h.accept('m7', { instanceId: 'inst', decide: async () => {}, ack: async () => {} })
  await h.handlePoll('inst', { messages: [], strip: [] })
  assert.deepEqual(strip().map(d => d.id), ['m7'])
})

test('an accepted redelivery is never acked shown: a failed write sends no ack and keeps it out of the strip', async () => {
  const store = memStore()
  let fail = true
  const injected = []
  const { h, strip } = handler(store, async t => { if (fail) throw new Error('socket down'); injected.push(t) })
  const accepted = { ...stripped, id: 'acc-1', run: 1, gate: 'accepted' }
  assert.deepEqual(await h.handlePoll('inst', { messages: [accepted], strip: [] }), [], 'no ack while the write fails')
  assert.deepEqual(strip(), [])
  fail = false
  assert.deepEqual(await h.handlePoll('inst', { messages: [accepted], strip: [] }), [{ id: 'acc-1', outcome: 'injected' }])
  assert.equal(injected.length, 1)
  assert.deepEqual(await h.handlePoll('inst', { messages: [accepted], strip: [] }), [{ id: 'acc-1', outcome: 'injected' }], 'redelivered again: re-acked, not re-injected')
  assert.equal(injected.length, 1)
})

test('a message already shown in the strip runs once when the hub sends it again as accepted', async () => {
  const injected = []
  const { h } = handler(memStore(), async text => void injected.push(text))
  const shown = await h.handlePoll('inst', { messages: [stripped], strip: [] })
  assert.deepEqual(shown, [{ id: 'm7', outcome: 'shown' }], 'first it waits in the strip')
  assert.equal(injected.length, 0)

  // A person accepted it outside this terminal: same id, now with run=1.
  const accepted = { ...stripped, run: 1, gate: 'accepted' }
  assert.deepEqual(await h.handlePoll('inst', { messages: [accepted], strip: [] }), [{ id: 'm7', outcome: 'injected' }])
  assert.equal(injected.length, 1)
  assert.deepEqual(h.currentStrip(), [], 'it leaves the strip')

  await h.handlePoll('inst', { messages: [accepted], strip: [] })
  assert.equal(injected.length, 1, 'a redelivery does not run it again')
})

test('one accepted outside that fails to be written sends no ack, stays in the strip and runs on the next delivery', async () => {
  let fail = true
  const injected = []
  const { h } = handler(memStore(), async t => { if (fail) throw new Error('socket down'); injected.push(t) })
  await h.handlePoll('inst', { messages: [stripped], strip: [] })
  const accepted = { ...stripped, run: 1, gate: 'accepted' }
  assert.deepEqual(await h.handlePoll('inst', { messages: [accepted], strip: [] }), [])
  assert.deepEqual(h.currentStrip().map(d => d.id), ['m7'])
  fail = false
  assert.deepEqual(await h.handlePoll('inst', { messages: [accepted], strip: [] }), [{ id: 'm7', outcome: 'injected' }])
  assert.equal(injected.length, 1)
  assert.deepEqual(h.currentStrip(), [])
})

test('one that ran and lost its stored mark is acked again, not run again', async () => {
  const store = memStore()
  const injected = []
  const { h } = handler(store, async t => { injected.push(t) })
  const accepted = { ...stripped, run: 1, gate: 'accepted' }
  await h.handlePoll('inst', { messages: [stripped], strip: [] })
  const before = structuredClone(store.m)
  await h.handlePoll('inst', { messages: [accepted], strip: [] })
  assert.equal(injected.length, 1)

  // A concurrent write puts the older dedupe back, where it was only shown.
  store.m.clear()
  for (const [k, v] of before) store.m.set(k, v)
  assert.deepEqual(await h.handlePoll('inst', { messages: [accepted], strip: [] }), [{ id: 'm7', outcome: 'injected' }])
  assert.equal(injected.length, 1)
})

test('one accepted at the terminal does not run twice when the hub sends it again meanwhile', async () => {
  const accepted = { ...stripped, run: 1, gate: 'accepted' }
  const poll = h => h.handlePoll('inst', { messages: [accepted], strip: [] })
  const injected = []
  const { h } = handler(memStore(), async t => { injected.push(t) })
  await h.handlePoll('inst', { messages: [stripped], strip: [] })
  const decide = async () => assert.deepEqual(await poll(h), [], 'while the decision is on its way')
  assert.deepEqual(await h.accept('m7', { instanceId: 'inst', decide, ack: async () => {} }), { ok: true })
  assert.equal(injected.length, 1)
  assert.deepEqual(await poll(h), [{ id: 'm7', outcome: 'injected' }], 'its ack was lost: acked again')
  assert.equal(injected.length, 1)
})

test('one accepted at the terminal and still not delivered runs once through its own retry', async () => {
  let fail = true
  const injected = []
  const { h } = handler(memStore(), async t => { if (fail) throw new Error('down'); injected.push(t) })
  await h.handlePoll('inst', { messages: [stripped], strip: [] })
  await h.accept('m7', { instanceId: 'inst', decide: async () => {}, ack: async () => {} })
  const accepted = { ...stripped, run: 1, gate: 'accepted' }
  assert.deepEqual(await h.handlePoll('inst', { messages: [accepted], strip: [] }), [], 'the hub sends it while the retry fails')
  fail = false
  const acks = await h.handlePoll('inst', { messages: [accepted], strip: [] })
  assert.ok(acks.length > 0 && acks.every(a => a.id === 'm7' && a.outcome === 'injected'))
  assert.equal(injected.length, 1)
})

test('onInbound hears of each message once, where it is injected: not for a redelivered id, not for the strip until accepted; `last` is the highest turn of the poll', async () => {
  const store = memStore()
  const heard = []
  const logs = []
  const h = createInboundHandler({
    store, adapter: { inject: async () => {} }, readMode: async () => ({ mode: 'bypassPermissions', fresh: true }), onStrip: async () => {},
    onInbound: async (d, opts) => { heard.push([d.id, opts.last]); if (d.id === 'boom') throw new Error('state gone') },
    log: m => void logs.push(m),
  })
  const msg = (id, turn, extra = {}) => ({ id, conversation_id: 'c', turn, seq: turn, max_turns: 10, from: { address: 'a/b/c' }, body: 'x', run: 1, gate: 'auto', ...extra })
  const acks = await h.handlePoll('inst', { messages: [msg('m1', 1), msg('m3', 3), msg('other', 1, { conversation_id: 'd' })], strip: [] })
  assert.equal(acks.length, 3)
  assert.deepEqual(heard, [['m1', false], ['m3', true], ['other', true]])
  heard.length = 0
  await h.handlePoll('inst', { messages: [msg('m1', 1)], strip: [] })
  assert.deepEqual(heard, [], 'a redelivery is acked from the store and never reaches the registry')
  await h.handlePoll('inst', { messages: [msg('boom', 4)], strip: [] })
  assert.match(logs.join('\n'), /thread registry skipped boom: state gone/)
  heard.length = 0
  await h.handlePoll('inst', { messages: [], strip: [{ ...stripped, id: 'm8' }] })
  assert.deepEqual(heard, [], 'a message waiting in the strip is not in the session yet')
  await h.accept('m8', { instanceId: 'inst', decide: async () => {}, ack: async () => {} })
  assert.deepEqual(heard, [['m8', true]])
})

const notice = (kind, payload) => ({ id: `n-${kind}`, kind, payload })
const merge = { repo: 'o/r', pr: 7, sha: 'abc1234', files: ['a.js'] }

async function pollNotices(notices) {
  const injected = []
  const shown = []
  const h = createInboundHandler({
    store: memStore(),
    adapter: { inject: async t => void injected.push(t) },
    readMode: async () => ({ mode: 'default', fresh: false }),
    onStrip: async () => {},
    show: line => void shown.push(line),
  })
  await h.handlePoll('inst', { messages: [], strip: [], notices })
  return { injected, shown }
}

test('notice repo_merge_started: shown in the log, no turn', async () => {
  const { injected, shown } = await pollNotices([notice('repo_merge_started', merge)])
  assert.equal(injected.length, 0)
  assert.equal(shown.length, 1)
  assert.match(shown[0], /^aviso del hub · Empezó el merge del PR #7 en o\/r/)
})

test('notice ci_finished with conclusion success: shown in the log, no turn', async () => {
  const { injected, shown } = await pollNotices([notice('ci_finished', { workflow: 'validate', repo: 'o/r', branch: 'x', conclusion: 'success' })])
  assert.equal(injected.length, 0)
  assert.match(shown[0], /Terminó el CI «validate».*success/)
})

test('notice ci_finished that is not success opens a turn', async () => {
  for (const conclusion of ['failure', 'cancelled', 'timed_out', undefined, 'SUCCESS', 'Success', true]) {
    const { injected, shown } = await pollNotices([notice('ci_finished', { workflow: 'validate', repo: 'o/r', branch: 'x', conclusion })])
    assert.equal(shown.length, 0, String(conclusion))
    assert.equal(injected.length, 1, String(conclusion))
    assert.match(injected[0], /^— Aviso del hub de sielay/)
  }
})

test('notice repo_merged without wake: shown in the log with its rebase instruction, no turn', async () => {
  const { injected, shown } = await pollNotices([notice('repo_merged', merge)])
  assert.equal(injected.length, 0)
  assert.equal(shown.length, 1)
  assert.match(shown[0], /rebasa/)
})

test('notice repo_merged with wake opens a turn, with its rebase instruction', async () => {
  const { injected, shown } = await pollNotices([notice('repo_merged', { ...merge, wake: true })])
  assert.equal(shown.length, 0)
  assert.equal(injected.length, 1)
  assert.match(injected[0], /rebasa/)
  assert.match(injected[0], /de este merge/)
})

test('an unknown notice kind opens a turn, as before', async () => {
  const { injected, shown } = await pollNotices([notice('deploy_verified', { x: 1 })])
  assert.equal(shown.length, 0)
  assert.equal(injected.length, 1)
  assert.match(injected[0], /deploy_verified/)
})

test('build and peer notices open a turn', async () => {
  const { injected, shown } = await pollNotices([
    notice('peer_unread', { to: 'a/b/c', minutes: 20, conversation_id: 'c1' }),
    notice('build_in_main', { build_id: 'b-1', ref: 'main' }),
  ])
  assert.equal(shown.length, 0)
  assert.equal(injected.length, 2)
})

test('without a show hook, a quiet kind still reaches the model', async () => {
  const injected = []
  const h = createInboundHandler({ store: memStore(), adapter: { inject: async t => void injected.push(t) }, readMode: async () => ({ mode: 'default', fresh: false }), onStrip: async () => {} })
  await h.handlePoll('inst', { messages: [], strip: [], notices: [notice('repo_merge_started', merge)] })
  assert.equal(injected.length, 1)
})

test('a quiet notice whose log fails still reaches the model', async () => {
  const injected = []
  const h = createInboundHandler({ store: memStore(), adapter: { inject: async t => void injected.push(t) }, readMode: async () => ({ mode: 'default', fresh: false }), onStrip: async () => {}, show: () => { throw new Error('x') }, log: () => { throw new Error('y') } })
  await h.handlePoll('inst', { messages: [], strip: [], notices: [notice('repo_merge_started', merge), notice('repo_merged', merge)] })
  assert.equal(injected.length, 2)
  assert.match(injected[0], /^— Aviso del hub de sielay/)
})

test('a message the dead instance injected but never acked is not injected again by the one that adopts it', async () => {
  const store = memStore()
  const injected = []
  const inject = async text => void injected.push(text)
  const delivery = { id: 'm9', conversation_id: 'c', seq: 1, turn: 1, max_turns: 10, from: { address: 'a/b/c' }, body: 'hola', run: 1, gate: 'accepted' }
  const dead = handler(store, inject)
  await dead.h.handlePoll('old', { messages: [delivery] }) // injected; the process dies before its ack reaches the hub
  assert.equal(injected.length, 1)
  const live = handler(store, inject)
  await live.h.handlePoll('new', { messages: [] })
  await live.h.adoptSeen('old', 'new')
  assert.deepEqual(await live.h.handlePoll('new', { messages: [delivery] }), [{ id: 'm9', outcome: 'injected' }], 'the hub redelivers it: acked with the first outcome')
  assert.equal(injected.length, 1, 'not injected twice')
  assert.deepEqual(store.m.get('seen.old'), [])
})

test('a message the dead instance accepted but never delivered is delivered by the one that adopts it', async () => {
  const store = memStore()
  let fail = true
  const injected = []
  const inject = async text => { if (fail) throw new Error('socket down'); injected.push(text) }
  const dead = handler(store, inject)
  await dead.h.handlePoll('old', { messages: [], strip: [stripped] })
  const r = await dead.h.accept('m7', { instanceId: 'old', decide: async () => {}, ack: async () => {} })
  assert.equal(r.ok, false, 'accepted, delivery failed; then the process dies')
  fail = false
  const live = handler(store, inject)
  await live.h.adoptPending('old', 'new')
  assert.deepEqual(await live.h.handlePoll('new', { messages: [], strip: [] }), [{ id: 'm7', outcome: 'injected' }])
  assert.equal(injected.length, 1)
  assert.deepEqual(store.m.get('accepted.old'), {})
  assert.deepEqual(store.m.get('accepted.new'), {})
})
