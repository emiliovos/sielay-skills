import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createInboundHandler } from '../../plugins/sielay-link/mod/link-inbound-handler.js'
import { INBOX_MAX, INBOX_TTL_MS, createInbox } from '../../plugins/sielay-link/mod/link-inbox.js'
import { ACK_MAX_CHARS, BOARD_MAX_MIN, DIGEST_MAX_LINES, boardDigest, isBoard } from '../../plugins/sielay-link/mod/link-board.js'
import { parseQuietRule } from '../../plugins/sielay-link/mod/link-quiet-hold.js'
import { runReadTool } from '../../plugins/sielay-link/mod/link-read-tool.js'

const MIN = 60_000
const board = parseQuietRule('AVANCE', 'tablero')

function memStore() {
  const m = new Map()
  return { get: async k => structuredClone(m.get(k)), set: async (k, v) => void m.set(k, structuredClone(v)) }
}

let seq = 0
const message = (body, from = 'emilio/vps-sielay/sielay-3', conv = 'c1') =>
  ({ id: `m${++seq}`, conversation_id: conv, turn: 1, max_turns: 10, from: { address: from }, body, run: 1, gate: 'auto' })

/** A session in the board mode; `busy` and `clock` are the test's to move. */
function session(maxMin = 'tablero', { withInbox = true, compact = false } = {}) {
  const store = memStore()
  const s = { injected: [], busy: false, clock: 0, registered: [] }
  s.inbox = withInbox ? createInbox(store, () => s.clock) : undefined
  s.h = createInboundHandler({
    store,
    inbox: s.inbox,
    compact: async () => compact,
    adapter: { inject: async text => void s.injected.push(text) },
    readMode: async () => ({ mode: 'bypassPermissions', fresh: true }),
    onStrip: async () => {},
    onInbound: async d => void s.registered.push(d.id),
    quietRule: async () => parseQuietRule('AVANCE', maxMin),
    isBusy: () => s.busy,
    now: () => s.clock,
  })
  s.poll = (...messages) => s.h.handlePoll('inst', { messages })
  return s
}

test('the rule: «tablero» is the board mode, with its own limit', () => {
  assert.equal(board.board, true)
  assert.equal(board.maxMs, BOARD_MAX_MIN * MIN)
  assert.equal(parseQuietRule('AVANCE', 'turno').board, undefined)
  assert.equal(parseQuietRule('', 'tablero'), null)
})

test('what waits: an AVANCE that asks nothing and a short acknowledgement', () => {
  assert.ok(isBoard(message('AVANCE\nPR #12 en verde, sha abc123'), board))
  assert.ok(isBoard(message('Recibido #9066, empiezo'), board))
  assert.ok(isBoard(message('#5756 recibida.'), board))
  assert.ok(isBoard(message('> **Enterado**, va'), board), 'markup in front of the acknowledgement')
  assert.ok(isBoard(message('AVANCE limpiada sielay-3 (checkpoint 12:10)', 'emilio/vps-sielay/vigia'), board))
})

test('an acknowledgement waits only when the line starts with it, it is short and asks for nothing', () => {
  for (const body of [
    'No he recibido tu ok para encolar',
    'Recibido. Necesito que autorices el deploy',
    'Enterado; falta el sí de Eduardo',
    'Anotado, pero el CI está en rojo',
    'Recibido. El deploy falló en CI, reviso',
    'Recibido, pero no puedo tomarlo: sigo en el build 12',
    'Recibido. Confirma la rama',
    'Recibido. Apruébame el push a main',
    'Recibido. Error 500 en prod',
    'Recibido; no pude correr las pruebas',
    'Recibido. Espera mi señal antes de mergear',
    'Ya quedó anotado',
    'Recibido.\nENCARGO #13: migra la DB',
    `Enterado. ${'detalle '.repeat(ACK_MAX_CHARS / 8)}`,
  ]) assert.equal(isBoard(message(body), board), false, body)
})

test('AVISO and the vigia sessions get no exception', () => {
  assert.equal(isBoard(message('AVISO: producción caída'), board), false)
  assert.equal(isBoard(message('AVISO (relevo de un sí de Eduardo)'), board), false)
  assert.equal(isBoard(message('BLOQUEO disco lleno', 'emilio/vps-sielay/vigia'), board), false)
  assert.equal(isBoard(message('listo para clear', 'emilio/vps-sielay/vigia'), board), false)
})

test('an ENCARGO never waits: behind markup, behind «Re:», with «recibido», from a vigia, or anywhere in the first line', () => {
  for (const [body, from] of [
    ['**ENCARGO #12** haz el PR'],
    ['Re: ENCARGO #12, va el plan'],
    ['> DUDA #3 1) sí 2) no'],
    ['ENCARGO #12\nrecibido tu plan'],
    ['Recibido, te paso el ENCARGO #13'],
    ['ENCARGO #14 limpieza', 'emilio/vps-sielay/vigia'],
  ]) assert.equal(isBoard(message(body, from), board), false, body)
})

test('the digest cuts lines at \\r, U+2028 and U+2029 too', () => {
  for (const sep of ['\r', '\u2028', '\u2029']) {
    const text = boardDigest([message(`AVANCE${sep}uno${sep}dos${sep}tres`)], 'emilio/vps-sielay/coordinador')
    assert.match(text, /AVANCE · uno … tres/, JSON.stringify(sep))
    assert.doesNotMatch(text, /dos|[\u2028\u2029\r]/, JSON.stringify(sep))
  }
})

test('more board messages than the inbox holds never push out an unread DUDA, and do not come back in link_read', async () => {
  const s = session('tablero', { compact: true })
  s.busy = true
  await s.poll(message('DUDA #4\n1) sí 2) no', 'emilio/vps-sielay/sielay-3', 'cduda'))
  await s.poll(...Array.from({ length: INBOX_MAX + 5 }, (_, i) => message(`AVANCE\nPR #${i} en verde`, 'emilio/vps-sielay/sielay-3', `c${i}`)))
  await s.h.onTurnStart()
  const unread = await s.inbox.take('inst')
  assert.deepEqual(unread.map(d => d.conversation_id), ['cduda'])
})

test('link_read with a conversation gives every board message of it, once, plus its unread ones', async () => {
  const s = session('tablero', { compact: true })
  s.busy = true
  await s.poll(message('AVANCE\nuno', 'emilio/vps-sielay/sielay-3', 'cX'), message('AVANCE\ndos', 'emilio/vps-sielay/sielay-3', 'cX'))
  await s.h.onTurnStart()
  s.busy = false
  await s.poll(message('DUDA #4\n1) sí 2) no', 'emilio/vps-sielay/sielay-3', 'cX'))
  const got = await s.inbox.take('inst', 'cX')
  assert.deepEqual(got.map(d => d.body.split('\n')[1]), ['uno', 'dos', '1) sí 2) no'])
  assert.equal((await s.inbox.take('inst', 'cX')).length, 1, 'given once: next time only the last one again')
})

test('a full inbox drops what was read and opened before a board message nobody opened', async () => {
  const s = session('tablero', { compact: true })
  s.busy = true
  await s.poll(message('AVANCE\nviejo', 'emilio/vps-sielay/sielay-3', 'cN'))
  await s.h.onTurnStart()
  s.busy = false
  for (let i = 0; i < INBOX_MAX - 1; i++) await s.poll(message(`DUDA #${i}\n1) sí`, 'emilio/vps-sielay/sielay-3', `d${i}`))
  await s.inbox.take('inst')
  await s.poll(message('DUDA #99\n1) sí', 'emilio/vps-sielay/sielay-3', 'd99'))
  const [d] = await s.inbox.take('inst', 'cN')
  assert.equal(d.body, 'AVANCE\nviejo')
})

test('a failed digest keeps the messages held for the next turn', async () => {
  const s = session()
  let fail = true
  s.busy = true
  await s.poll(message('AVANCE\nPR #12 en verde'))
  const orig = s.injected.push.bind(s.injected)
  s.injected.push = text => { if (fail) throw new Error('down'); return orig(text) }
  await s.h.onTurnStart()
  assert.equal(s.injected.length, 0)
  fail = false
  await s.h.onTurnStart()
  assert.equal(s.injected.length, 1)
  assert.match(s.injected[0], /PR #12 en verde/)
})

test('what never waits: DUDA, DECISIÓN, ALERTA, ENCARGO, a question, a waking word and FINAL', () => {
  for (const body of [
    'DUDA #3\n1) sí 2) no',
    'DECISIÓN #9067\norden nuevo',
    'ALERTA vigía: sielay-4 sin respuesta',
    'ENCARGO #12\nrecibido tu plan; ahora haz el PR',
    'AVANCE\n¿lo encolo?',
    'AVANCE\nfalta la DECISIÓN de Emilio',
    'AVANCE FINAL\nPR #12 mergeado',
    'recibido, ¿sigo?',
  ]) assert.equal(isBoard(message(body), board), false, body)
  assert.equal(isBoard(message('ALERTA caída del hub', 'emilio/vps-sielay/vigia'), board), false)
  assert.equal(isBoard(message('Te paso el diff', 'emilio/vps-sielay/sielay-3'), board), false)
  assert.equal(isBoard(message('AVANCE\nPR #12 en verde'), parseQuietRule('AVANCE', 'turno')), false)
})

test('inside a turn a board message is acked and not injected, until the next turn start', async () => {
  const s = session()
  s.busy = true
  const acks = await s.poll(message('AVANCE\nPR #12 en verde'), message('Recibido, voy'))
  assert.deepEqual(acks.map(a => a.outcome), ['injected', 'injected'])
  assert.equal(s.injected.length, 0)
  await s.poll()
  assert.equal(s.injected.length, 0, 'a poll inside a turn does not send a digest')
  await s.h.onTurnStart()
  assert.equal(s.injected.length, 1, 'one digest for both')
  assert.match(s.injected[0], /Tablero de link: 2 mensaje/)
  assert.match(s.injected[0], /PR #12 en verde/)
  assert.match(s.injected[0], /Recibido, voy/)
})

test('the whole message stays for link_read and its thread is registered', async () => {
  const s = session()
  const m = message('AVANCE\nPR #12 en verde\nrun 77, sha abc123\ntodo bien')
  await s.poll(m)
  await s.h.onTurnStart()
  assert.deepEqual(s.registered, [m.id])
  assert.deepEqual(await s.inbox.take('inst'), [], 'already read: link_read without a conversation does not repeat it')
  const [read] = await s.inbox.take('inst', m.conversation_id)
  assert.equal(read.body, m.body)
  assert.match(s.injected[0], /AVANCE · PR #12 en verde/, 'the header alone says nothing: the second line joins it')
  assert.doesNotMatch(s.injected[0], /run 77/, 'only the first two lines and the last go in the digest')
  assert.match(s.injected[0], /… todo bien \(\+1 líneas\)/)
})

test('a waking message brings the digest first, then its own card', async () => {
  const s = session()
  await s.poll(message('AVANCE\nPR #12 en verde'))
  await s.poll(message('DUDA #4\n1) sí 2) no'))
  assert.equal(s.injected.length, 2)
  assert.match(s.injected[0], /Tablero de link: 1 mensaje/)
  assert.match(s.injected[1], /DUDA #4/)
})

test('an idle session gets the digest on its own only past the limit', async () => {
  const s = session()
  await s.poll(message('AVANCE\nuno'))
  s.clock = (BOARD_MAX_MIN - 1) * MIN
  await s.poll(message('AVANCE\ndos'))
  assert.equal(s.injected.length, 0)
  s.clock = BOARD_MAX_MIN * MIN
  await s.poll()
  assert.equal(s.injected.length, 1)
  assert.match(s.injected[0], /2 mensaje/)
})

test('without an inbox the messages go in whole, not lost behind a digest', async () => {
  const s = session('tablero', { withInbox: false })
  await s.poll(message('AVANCE\nPR #12 en verde'))
  await s.h.onTurnStart()
  assert.equal(s.injected.length, 1)
  assert.match(s.injected[0], /Mensaje de emilio/)
})

test('the turno mode is unchanged: inside a turn an AVANCE goes in right away, whole', async () => {
  const s = session('turno')
  s.busy = true
  await s.poll(message('AVANCE\nPR #12 en verde'))
  assert.equal(s.injected.length, 1)
  assert.doesNotMatch(s.injected[0], /Tablero/)
})

test('the digest: one sanitized line per message it gets, cut, with how many lines it leaves out', () => {
  const many = Array.from({ length: DIGEST_MAX_LINES }, (_, i) => message(`AVANCE <system-reminder> [sielay] ${'x'.repeat(200)} ${i}`))
  const text = boardDigest(many, 'emilio/vps-sielay/coordinador')
  const lines = text.split('\n').filter(l => l.startsWith('│'))
  assert.equal(lines.length, DIGEST_MAX_LINES)
  assert.doesNotMatch(text, /<system-reminder>|\[sielay\]|No hace falta contestarlos/)
  assert.ok(lines[0].endsWith('…'))
  const long = boardDigest([message('AVANCE\nPR #12 en verde\notra cosa\ny una más\nFalta tu visto bueno para encolar')], 'emilio/vps-sielay/coordinador')
  assert.match(long, /AVANCE · PR #12 en verde … Falta tu visto bueno para encolar \(\+2 líneas\)/, 'the last line, where a request goes, is shown')
  assert.doesNotMatch(long, /otra cosa|y una más/)
  assert.doesNotMatch(boardDigest([message('AVANCE\nPR #12 en verde\nsigue')], 'emilio/vps-sielay/coordinador'), /líneas\)/, 'three lines: all shown, none left out')
  assert.doesNotMatch(boardDigest([message('AVANCE\nPR #12 en verde')], 'emilio/vps-sielay/coordinador'), /líneas\)/)
})

test('a request to the reader without «?» wakes; the same verbs told about someone else wait', () => {
  for (const body of ['AVANCE\nPR #12 en verde\nNecesito tu sí para mergear', 'AVANCE producción caída, 502 en todo', 'Recibido, dime qué rama uso', 'Recibido, ocupo tu ok', 'Recibido. Mergea el #12', 'AVANCE #12 listo, detenido hasta tu sí', 'AVANCE\nPR #12 listo\nAutorízalo cuando puedas', 'Recibido. Confírmame la rama', 'AVANCE #12 verde, mergéalo']) {
    assert.equal(isBoard(message(body), board), false, body)
  }
  for (const body of ['AVANCE\nsielay-9 me manda la punta a las 15:00', 'AVANCE el cron revisa cada 5 min; espera-si-ok rojo, esperado']) {
    assert.equal(isBoard(message(body), board), true, body)
  }
})

for (const total of [DIGEST_MAX_LINES + 1, INBOX_MAX + 5]) {
  test(`${total} board messages go in as digests of at most ${DIGEST_MAX_LINES}, and each one stays readable by its conversation`, async () => {
    const s = session('tablero', { compact: true })
    s.busy = true
    await s.poll(...Array.from({ length: total }, (_, i) => message(`AVANCE\nPR #${i} en verde`, 'emilio/vps-sielay/sielay-3', `c${i}`)))
    await s.h.onTurnStart()
    const digests = s.injected.filter(t => t.startsWith('— Tablero de link'))
    assert.equal(digests.length, Math.ceil(total / DIGEST_MAX_LINES))
    const rows = digests.flatMap(t => t.split('\n').filter(l => l.startsWith('│')))
    assert.equal(rows.length, total)
    assert.doesNotMatch(digests.join('\n'), /y \d+ más/)
    for (let i = 0; i < total; i++) {
      assert.ok(rows.some(r => r.includes(`conv=c${i} `)), `c${i} in a digest`)
      assert.deepEqual((await s.inbox.take('inst', `c${i}`)).map(d => d.body), [`AVANCE\nPR #${i} en verde`], `c${i} in link_read`)
    }
  })
}

test('a digest that fails halfway keeps only what did not go in, so nothing goes in twice', async () => {
  const s = session('tablero', { compact: true })
  s.busy = true
  const total = DIGEST_MAX_LINES + 15
  await s.poll(...Array.from({ length: total }, (_, i) => message(`AVANCE\nPR #${i} en verde`, 'emilio/vps-sielay/sielay-3', `c${i}`)))
  const orig = s.injected.push.bind(s.injected)
  let digests = 0
  s.injected.push = text => { if (text.startsWith('— Tablero de link') && ++digests === 2) throw new Error('down'); return orig(text) }
  await s.h.onTurnStart()
  await s.h.onTurnStart()
  const rows = s.injected.filter(t => t.startsWith('— Tablero de link')).flatMap(t => t.split('\n').filter(l => l.startsWith('│')))
  assert.equal(rows.length, total, 'every message once, none twice')
  for (let i = 0; i < total; i++) assert.equal(rows.filter(r => r.includes(`conv=c${i} `)).length, 1, `c${i} once`)
})

test('every request root wakes behind an AVANCE heading, and «aut#N» too', () => {
  for (const w of ['Necesito', 'Autorízalo', 'autorización', 'aprobación', 'apruébalo', 'confírmalo', 'confirmación', 'mergéalo', 'pido',
    'Falta tu', 'no tengo acceso', 'avísame', 'pásame', 'dame', 'urge', 'bloqueado', 'caída', 'no pude', 'requiero', 'dime', 'ocupo', 'tu sí', 'tu ok', 'aut#12',
    'aprobarlo', 'aprobarla', 'confirmarme', 'mergearlo', 'pedimos', 'urgente', 'dígame', 'no puedo', 'no tengo permiso']) {
    assert.equal(isBoard(message(`AVANCE\nPR #12 listo\n${w} esto`), board), false, w)
  }
  // Told, not asked: a denied need, a permission already given and one's own check.
  for (const w of ['no necesito nada de ti', 'sin necesitar acción', 'merge autorizado por Emilio', 'lo autorizó Emilio', 'voy a confirmar en CI']) {
    assert.equal(isBoard(message(`AVANCE\nPR #12 listo\n${w}`), board), true, w)
  }
})

test('a body in NFD wakes like its NFC form, and so does the reader\'s own full address', () => {
  assert.equal(isBoard(message('AVANCE\naprobacio\u0301n para encolar'), board), false)
  assert.equal(isBoard(message('AVANCE\npa\u0301same el sha'), board), false)
  const self = 'emilio/vps-sielay/sielay-5'
  assert.equal(isBoard(message('AVANCE\nPR #12 listo\npara emilio/vps-sielay/sielay-5'), board, self), false)
  assert.equal(isBoard(message('AVANCE\nPR #12 listo\npara emilio/vps-sielay/sielay-6'), board, self), true)
  assert.equal(isBoard(message('AVANCE\nPR #12 listo\npara emilio/vps-sielay/sielay-50'), board, self), true, 'not a prefix')
  assert.equal(isBoard(message('AVANCE\nPR #12 listo\n(emilio/vps-sielay/sielay-5)'), board, self), false)
})

const fill = async (inbox, n, from = 0, conv = (i) => `c${i}`) => {
  for (let i = from; i < from + n; i++) await inbox.add('i', { ...message(`AVANCE\nPR #${i}`, 'emilio/vps-sielay/sielay-3', conv(i)), id: `m${i}` }, { read: true })
}

test('only the board messages the cap pushes out count, for 24 h, and link_read asks to repeat them once per conversation', async () => {
  const store = memStore()
  let t = 1_000
  const inbox = createInbox(store, async () => t)
  await fill(inbox, 200 + 2)
  const deps = { inbox, instanceId: async () => 'i', selfAddress: async () => undefined }
  assert.match((await runReadTool({ conversation: 'c0' }, deps)).result, /^Un mensaje del tablero de esta conversación salió del buzón local sin abrirse \(tope de 200\)/)
  const again = (await runReadTool({ conversation: 'c0' }, deps)).result
  assert.doesNotMatch(again, /esta conversación/, 'told once')
  assert.match(again, /^No hay mensajes sin leer\. Un mensaje del tablero salió del buzón local sin abrirse por el tope de 200 desde las \d\d:\d\d\./, 'one, in singular')
  assert.match((await runReadTool({}, deps)).result, /^No hay mensajes sin leer\. Un mensaje/)
  assert.match((await runReadTool({ conversation: 'c2' }, deps)).result, /PR #2/, 'a kept one is still whole')
  t += INBOX_TTL_MS + 1
  assert.equal((await runReadTool({}, deps)).result, 'No hay mensajes sin leer.', 'what expires after a day is not lost, and the count goes back to zero')
})

test('several pushed out are told in plural, and a conversation with something newer kept is not asked to repeat', async () => {
  const store = memStore()
  let t = 1_000
  const inbox = createInbox(store, async () => ++t)
  await fill(inbox, 3, 0, () => 'x')
  await fill(inbox, 3, 3, () => 'y')
  await fill(inbox, 200 - 1, 6)
  await fill(inbox, 1, 300, () => 'y')
  const deps = { inbox, instanceId: async () => 'i', selfAddress: async () => undefined }
  assert.match((await runReadTool({ conversation: 'x' }, deps)).result, /^3 mensajes del tablero de esta conversación salieron/)
  const y = (await runReadTool({ conversation: 'y' }, deps)).result
  assert.doesNotMatch(y, /repita/, 'its newer message is kept')
  assert.match(y, /PR #300/)
})

test('a failing count does not lose the messages link_read is giving, and the inbox is stored before the count', async () => {
  const store = memStore()
  const inbox = createInbox(store, async () => 1_000)
  await inbox.add('i', { ...message('AVANCE\nPR #1'), id: 'm1' })
  const broken = { ...inbox, dropped: async () => { throw new Error('store down') } }
  assert.match((await runReadTool({}, { inbox: broken, instanceId: async () => 'i', selfAddress: async () => undefined })).result, /PR #1/)
  const failing = { get: store.get, set: async (k, v) => { if (k.endsWith('.boardDropped')) throw new Error('store down'); return store.set(k, v) } }
  const inbox2 = createInbox(failing, async () => 1_000)
  await assert.rejects(fill(inbox2, 200 + 1))
  assert.equal((await store.get('inbox.i')).length, 200, 'the trimmed inbox was stored first')
})
