import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createInboundHandler } from '../../plugins/sielay-link/mod/link-inbound-handler.js'
import { createPollLoop, settleAcks, MAX_ACKS_PER_POLL } from '../../plugins/sielay-link/mod/link-poll-loop.js'
import { parseQuietRule } from '../../plugins/sielay-link/mod/link-quiet-hold.js'
import { HubError } from '../../plugins/sielay-link/mod/link-hub-client.js'
import { BATCH_MAX } from '../../plugins/sielay-link/mod/link-batch.js'

const MIN = 60_000
const NEW_HUB = { ack_outcomes: ['injected', 'shown', 'quiet_held'] }
const message = (id, body = `AVANCE ${id}`) => ({ id, conversation_id: 'c', turn: 1, max_turns: 10, from: { address: 'a/b/c' }, body, run: 1, gate: 'auto' })
const quiet = id => ({ id, outcome: 'quiet_held' })
const done = id => ({ id, outcome: 'injected' })

function memStore() {
  const m = new Map()
  return { m, get: async k => structuredClone(m.get(k)), set: async (k, v) => void m.set(k, structuredClone(v)) }
}

function handlerOver({ store = memStore(), spec = 'AVANCE', maxMin, inbox, fail = () => false } = {}) {
  const s = { store, injected: [], busy: false, clock: 0 }
  s.h = createInboundHandler({
    store,
    inbox,
    adapter: { inject: async text => { if (fail()) throw new Error('socket down'); s.injected.push(text) } },
    readMode: async () => ({ mode: 'bypassPermissions', fresh: true }),
    onStrip: async () => {},
    quietRule: async () => parseQuietRule(spec, maxMin),
    isBusy: () => s.busy,
    now: () => s.clock,
  })
  return s
}

/** The real loop and handler; each `step` runs one poll, answered by the next entry of `answers`. */
function loopOver(answers, options) {
  const s = handlerOver(options)
  const timers = []
  s.sent = []
  const loop = createPollLoop({
    schedule: (ms, fn) => timers.push(fn),
    getClient: () => ({
      poll: async body => {
        s.sent.push(body.ack ?? [])
        const a = answers.shift() ?? {}
        if (a instanceof Error) throw a
        return a
      },
    }),
    buildSession: async () => ({ instance_id: 'inst' }),
    handler: s.h,
    isOff: async () => false,
  })
  loop.start()
  s.step = async () => {
    const fn = timers.shift()
    assert.ok(fn, 'a timer is scheduled')
    fn()
    for (let i = 0; i < 100 && timers.length === 0; i++) await new Promise(r => setImmediate(r))
  }
  return s
}

const hub = (extra, ...messages) => ({ ...extra, messages })

test('new hub: the hold is acked quiet_held and the turn start acks injected, once', async () => {
  const s = loopOver([hub(NEW_HUB, message('m1')), hub(NEW_HUB), hub(NEW_HUB), hub(NEW_HUB)])
  await s.step()
  await s.step()
  assert.deepEqual(s.sent[1], [quiet('m1')])
  assert.equal(s.injected.length, 0)
  await s.h.onTurnStart()
  assert.equal(s.injected.length, 1)
  await s.step()
  assert.deepEqual(s.sent[2], [done('m1')])
  await s.step()
  assert.deepEqual(s.sent[3], [])
})

test('new hub: a release made by a poll that found it due rides the next one', async () => {
  const s = loopOver([hub(NEW_HUB, message('m1')), hub(NEW_HUB), hub(NEW_HUB)])
  await s.step()
  s.clock = 10 * MIN
  await s.step()
  assert.equal(s.injected.length, 1)
  await s.step()
  assert.deepEqual(s.sent[2], [done('m1')])
})

test('new hub: a waking message releases what waited, and both are acked', async () => {
  const s = loopOver([hub(NEW_HUB, message('m1')), hub(NEW_HUB, message('m2', 'ALERTA · CI rojo'))])
  await s.step()
  await s.step()
  await s.step()
  assert.deepEqual(s.sent[2].toSorted((a, b) => a.id.localeCompare(b.id)), [done('m1'), done('m2')])
})

test('new hub: released before quiet_held left, only injected goes out', async () => {
  const s = loopOver([hub(NEW_HUB, message('m1')), hub(NEW_HUB)])
  await s.step()
  await s.h.onTurnStart()
  await s.step()
  assert.deepEqual(s.sent[1], [done('m1')])
})

test('old hub: the hold is acked injected and the release adds no ack', async () => {
  const s = loopOver([hub({}, message('m1')), hub({}), hub({})])
  await s.step()
  await s.step()
  assert.deepEqual(s.sent[1], [done('m1')])
  await s.h.onTurnStart()
  assert.equal(s.injected.length, 1)
  await s.step()
  assert.deepEqual(s.sent[2], [])
})

test('a list without quiet_held is no support', async () => {
  const h = handlerOver().h
  assert.deepEqual(await h.handlePoll('inst', hub({ ack_outcomes: ['injected', 'shown'] }, message('m1'))), [done('m1')])
})

test('a rollback refuses the poll with 400: the pending quiet_held goes again as injected', async () => {
  const s = loopOver([hub(NEW_HUB, message('m1')), new HubError('http', 'hub answered 400', { status: 400 }), {}])
  await s.step()
  await s.step()
  assert.deepEqual(s.sent[1], [quiet('m1')])
  await s.step()
  assert.deepEqual(s.sent[2], [done('m1')])
})

test('any other failed poll keeps quiet_held for the retry', async () => {
  const s = loopOver([hub(NEW_HUB, message('m1')), new HubError('network', 'down'), hub(NEW_HUB)])
  await s.step()
  await s.step()
  await s.step()
  assert.deepEqual(s.sent[2], [quiet('m1')])
})

test('a redelivery answered by a hub that stopped listing quiet_held is re-acked injected', async () => {
  const s = loopOver([hub(NEW_HUB, message('m1')), hub({}, message('m1'))])
  await s.step()
  await s.step()
  await s.step()
  assert.deepEqual(s.sent[2], [done('m1')])
})

test('a redelivery is re-acked quiet_held while it waits and injected after the release, also across a reload', async () => {
  const first = handlerOver()
  await first.h.handlePoll('inst', hub(NEW_HUB, message('m1')))
  const second = handlerOver({ store: first.store })
  assert.deepEqual(await second.h.handlePoll('inst', hub(NEW_HUB, message('m1'))), [quiet('m1')])
  await second.h.onTurnStart()
  assert.equal(second.injected.length, 1)
  assert.deepEqual(second.h.takeReleased(), [done('m1')])
  assert.deepEqual(second.h.takeReleased(), [])
  assert.deepEqual(await second.h.handlePoll('inst', hub(NEW_HUB, message('m1'))), [done('m1')])
})

test('a failed delivery releases nothing until it goes in', async () => {
  let down = true
  const s = handlerOver({ fail: () => down })
  await s.h.handlePoll('inst', hub(NEW_HUB, message('m1')))
  await s.h.onTurnStart()
  assert.deepEqual(s.h.takeReleased(), [])
  down = false
  await s.h.onTurnStart()
  assert.deepEqual(s.h.takeReleased(), [done('m1')])
})

test('board mode: every message of the digest is acked injected', async () => {
  const s = handlerOver({ maxMin: 'tablero', inbox: { add: async () => {} } })
  assert.deepEqual(await s.h.handlePoll('inst', hub(NEW_HUB, message('m1'), message('m2'))), [quiet('m1'), quiet('m2')])
  await s.h.onTurnStart()
  assert.equal(s.injected.length, 1)
  assert.deepEqual(s.h.takeReleased(), [done('m1'), done('m2')])
})

test('settling keeps the release over a quiet_held of the same id, in either order, and touches nothing else', () => {
  const shown = { id: 's', outcome: 'shown' }
  for (const acks of [[quiet('a'), done('a')], [done('a'), quiet('a')]]) assert.deepEqual(settleAcks(acks, true), [done('a')])
  assert.deepEqual(settleAcks([quiet('a'), shown, done('b')], true), [quiet('a'), shown, done('b')])
  assert.deepEqual(settleAcks([quiet('a'), shown], false), [done('a'), shown])
})

const ids = Array.from({ length: 101 }, (_, i) => `m${i}`)
const many = () => hub(NEW_HUB, ...ids.map(id => message(id)))

test('101 pending acks go as 100 and then 1, both when held and when released', async () => {
  assert.equal(MAX_ACKS_PER_POLL, 100)
  const s = loopOver([many(), hub(NEW_HUB), hub(NEW_HUB), hub(NEW_HUB), hub(NEW_HUB)])
  await s.step()
  await s.step()
  await s.step()
  assert.deepEqual(s.sent[1], ids.slice(0, 100).map(quiet))
  assert.deepEqual(s.sent[2], ids.slice(100).map(quiet))
  // A turn start brings at most BATCH_MAX held ones; the rest stay held for the next one.
  for (let turn = 0; turn < Math.ceil(ids.length / BATCH_MAX); turn++) await s.h.onTurnStart()
  assert.equal(s.injected.length, Math.ceil(ids.length / BATCH_MAX))
  await s.step()
  await s.step()
  assert.deepEqual(s.sent[3], ids.slice(0, 100).map(done))
  assert.deepEqual(s.sent[4], ids.slice(100).map(done))
})

test('a refused poll never grows the batch past 100, and nothing is lost', async () => {
  const refused = () => new HubError('http', 'hub answered 400', { status: 400 })
  const s = loopOver([many(), refused(), refused(), {}, {}])
  for (let i = 0; i < 5; i++) await s.step()
  for (const n of [1, 2, 3]) assert.equal(s.sent[n].length, 100)
  assert.deepEqual(s.sent[3], ids.slice(0, 100).map(done))
  assert.deepEqual(s.sent[4], ids.slice(100).map(done))
})
