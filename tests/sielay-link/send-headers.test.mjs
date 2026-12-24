import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NEUTRAL_HEADER, parseSendHeaders, applySendHeader } from '../../plugins/sielay-link/mod/link-send-headers.js'
import { runLinkTool } from '../../plugins/sielay-link/mod/link-tools.js'
import { LINK_TOOL_SPECS } from '../../plugins/sielay-link/mod/link-tool-specs.js'
import { parseQuietRule, isQuiet } from '../../plugins/sielay-link/mod/link-quiet-hold.js'

const SPEC = 'DECISIÓN #k|AVANCE|ALERTA|DUDA #k'
const rule = parseSendHeaders(SPEC, { builtIn: true })

test('sin la variable el texto sale tal cual', () => {
  assert.equal(parseSendHeaders(undefined), null)
  assert.equal(parseSendHeaders('  |  ', { builtIn: true }), null)
  assert.deepEqual(applySendHeader('hola', null), { text: 'hola', notice: null })
})

test('con encabezado sale tal cual y sin aviso; el #k es opcional', () => {
  const ok = ['AVANCE\nPR abierto', 'ALERTA: CI caído', 'DUDA #3 ¿merge?', 'DUDA ¿merge?', 'DECISIÓN #98', '\n  AVANCE · listo',
    'ENCARGO\nhaz X', 'ENCARGO #12 haz X', 'DECISIÓN#7 va']
  for (const t of ok) assert.deepEqual(applySendHeader(t, rule), { text: t, notice: null }, t)
})

test('DECISIÓN sin número se niega y el aviso dice qué hacer sin decir quién numera', () => {
  for (const t of ['DECISIÓN tomada', 'DECISIÓN\nva', 'DECISIÓN: va', 'DECISIÓN #k va', 'DECISIÓN #98abc va', 'DECISIÓN']) {
    const r = applySendHeader(t, rule)
    assert.match(r.deny ?? '', /DECISIÓN sin número o con otra forma no sale.*libreta.*link_reply.*#k.*ENCARGO/, t)
    assert.doesNotMatch(r.deny, /coordinador|operacion/, t)
  }
  assert.equal(applySendHeader('DUDA #98abc', rule).deny, undefined, 'el #k opcional sigue para los demás')
})

test('una DECISIÓN con otra forma se niega aunque lleve número, porque el freno no la vería', () => {
  const variants = ['**DECISIÓN #3** va', '> DECISIÓN #3', '# DECISIÓN #3', '✅ DECISIÓN #3', 'DECISIO\u0301N #3 va',
    'Decisión: sí', 'decisión sí a mergear', 'DECISION sí', '**DECISIÓN** sí', 'Decisión #3 va', 'DECISIÓN\u200B #3']
  for (const t of variants) {
    const r = applySendHeader(t, rule)
    assert.match(r.deny ?? '', /`DECISIÓN #k` al principio de la primera línea/, t)
    assert.equal(r.text, t, t)
  }
  for (const t of ['DECISIONES del día', 'decisiones', 'Indecisión']) assert.equal(applySendHeader(t, rule).text, `${NEUTRAL_HEADER}\n${t}`, t)
})

test('con la variable sin acento, DECISION #k sale y DECISION sin número se niega', () => {
  const plain = parseSendHeaders('DECISION #k|AVANCE', { builtIn: true })
  assert.deepEqual(applySendHeader('DECISION #3 va', plain), { text: 'DECISION #3 va', notice: null })
  assert.ok(applySendHeader('DECISION sí', plain).deny)
  assert.ok(applySendHeader('DECISIÓN sí', plain).deny)
})

test('DECISION #k sin acento sale con la variable con acento, y al revés, porque el freno reclama las dos', () => {
  for (const t of ['DECISION #7 x', 'DECISION#7']) assert.deepEqual(applySendHeader(t, rule), { text: t, notice: null }, t)
  const plain = parseSendHeaders('DECISION #k|AVANCE', { builtIn: true })
  assert.deepEqual(applySendHeader('DECISIÓN #3 va', plain), { text: 'DECISIÓN #3 va', notice: null })
  assert.ok(applySendHeader('DECISION #3', parseSendHeaders('AVANCE', { builtIn: true })).deny, 'sin DECISIÓN en la variable se sigue negando')
})

test('una DECISIÓN tras una viñeta numerada o un «Re:» se niega en vez de salir con MENSAJE', () => {
  for (const t of ['1. DECISIÓN #3 va', '2) DECISIÓN #3', 'Re: DECISIÓN #3', 'RE:DECISIÓN #3', 'Fwd: Re: DECISIÓN #3', 'RV: decisión sí']) {
    const r = applySendHeader(t, rule)
    assert.match(r.deny ?? '', /`DECISIÓN #k` al principio de la primera línea/, t)
    assert.equal(r.text, t, t)
  }
  for (const t of ['1. Indecisión', 'Re: hola', 'Re: DECISIONES del día', 'Te confirmo la DECISIÓN #5']) {
    assert.equal(applySendHeader(t, rule).text, `${NEUTRAL_HEADER}\n${t}`, t)
  }
  assert.deepEqual(applySendHeader('AVANCE sobre la DECISIÓN #8697', rule), { text: 'AVANCE sobre la DECISIÓN #8697', notice: null })
})

test('sin DECISIÓN en la variable, una DECISIÓN se niega como en la 1.23.0', () => {
  assert.ok(applySendHeader('DECISIÓN #3 va', parseSendHeaders('AVANCE', { builtIn: true })).deny)
})

test('MENSAJE escrito a mano no se repite ni avisa', () => {
  for (const t of ['MENSAJE\nhola', '  MENSAJE: hola']) assert.deepEqual(applySendHeader(t, rule), { text: t, notice: null }, t)
  assert.equal(applySendHeader('MENSAJES\nhola', rule).text, 'MENSAJE\nMENSAJES\nhola')
})

test('sin encabezado sale con el neutro y avisa', () => {
  for (const t of ['hola', 'AVANCES del día', 'avance', 'Te cuento\nAVANCE', 'ENCARGOS', 'DECISIONES']) {
    const r = applySendHeader(t, rule)
    assert.equal(r.text, `${NEUTRAL_HEADER}\n${t}`, t)
    assert.match(r.notice, /Salió con «MENSAJE».*«ENCARGO #k»/, t)
  }
})

test('el neutro no es AVANCE ni DECISIÓN y ningún camino automático escribe DECISIÓN', () => {
  assert.ok(!/^(AVANCE|DECISI)/i.test(NEUTRAL_HEADER))
  for (const t of ['hola', 'DECISIÓN tomada', 'AVANCE', 'decisión #3 en minúsculas']) {
    const added = applySendHeader(t, rule).text.slice(0, -t.length)
    assert.ok(!/DECISI/i.test(added), t)
  }
  assert.equal(rule.re.test(NEUTRAL_HEADER), false, 'el neutro tampoco es uno de los encabezados de la regla')
})

test('ENCARGO solo se agrega a link_send, no a la regla de espera', () => {
  assert.deepEqual(parseSendHeaders('AVANCE').labels, ['AVANCE'])
  assert.deepEqual(parseSendHeaders('AVANCE|ENCARGO #k', { builtIn: true }).labels, ['AVANCE', 'ENCARGO #k'])
  assert.equal(isQuiet('ENCARGO x', parseQuietRule('AVANCE')), false)
  assert.equal(isQuiet('AVANCE x', parseQuietRule('AVANCE')), true)
})

test('en la regla de espera el #k sigue pidiendo número', () => {
  const quiet = parseQuietRule('AVANCE|DUDA #k')
  assert.equal(isQuiet('DUDA ¿sigo?', quiet), false)
  assert.equal(isQuiet('DUDA #3 ¿sigo?', quiet), true)
  assert.equal(isQuiet('DUDA #3abc', quiet), false)
  assert.equal(isQuiet('DUDA#3 ¿sigo?', quiet), false, 'sin espacio antes del # no espera, como en la 1.23.0')
})

test('los caracteres de regex en la variable se toman literales', () => {
  const r = parseSendHeaders('[x]|a.b')
  assert.equal(applySendHeader('[x] hola', r).notice, null)
  assert.equal(applySendHeader('aXb hola', r).text, `${NEUTRAL_HEADER}\naXb hola`)
})

test('la descripción de link_send dice los encabezados y que no autorizan', () => {
  const d = LINK_TOOL_SPECS.find(s => s.name === 'link_send').description
  for (const w of ['DECISIÓN #k', 'AVANCE', 'ALERTA', 'DUDA #k', 'ENCARGO #k', '«MENSAJE»', 'aut#N']) assert.ok(d.includes(w), w)
})

const deps = sent => ({
  client: {
    send: async b => (sent.push(b), Array.isArray(b.to)
      ? { results: b.to.map(to => ({ ok: true, to, conversation_id: `c-${to}` })) }
      : { id: 'm', conversation_id: 'c1', turn: 1, turns_left: 9, gate: 'auto', status: 'queued' }),
    peers: async () => ({}),
  },
  sessionFrom: async () => ({ name: 'api' }),
  conversationPeer: async () => 'a/b/c',
  rememberConversation: async () => {},
  newId: () => 'id',
  selfAddress: async () => undefined,
  sendHeaders: SPEC,
})

test('link_send sin encabezado sale con el neutro y avisa, a uno o a varios', async () => {
  const sent = []
  const d = deps(sent)
  const one = await runLinkTool('link_send', { to: 'a/b/c', text: 'hola' }, d)
  assert.equal(one.deny, undefined)
  assert.match(one.result, /\nSalió con «MENSAJE»/)
  const many = await runLinkTool('link_send', { to: ['a/b/c', 'a/b/d'], text: 'hola' }, d)
  assert.equal(many.deny, undefined)
  assert.match(many.result, /\nSalió con «MENSAJE»/)
  assert.deepEqual(sent.map(b => b.body), ['MENSAJE\nhola', 'MENSAJE\nhola'])
})

test('link_send con ENCARGO sin número sale tal cual y sin aviso', async () => {
  const sent = []
  const r = await runLinkTool('link_send', { to: 'a/b/c', text: 'ENCARGO\nhaz X' }, deps(sent))
  assert.doesNotMatch(r.result, /Salió/)
  assert.equal(sent[0].body, 'ENCARGO\nhaz X')
})

test('link_reply queda libre y sin encabezado agregado', async () => {
  const sent = []
  const r = await runLinkTool('link_reply', { conversation: 'c1', text: 'ok' }, deps(sent))
  assert.equal(r.deny, undefined)
  assert.equal(sent[0].body, 'ok')
})

test('link_send con DECISIÓN sin número se niega y no llega al hub', async () => {
  const sent = []
  const r = await runLinkTool('link_send', { to: 'a/b/c', text: 'DECISIÓN sí a mergear' }, deps(sent))
  assert.match(r.deny ?? '', /DECISIÓN sin número/)
  assert.equal(sent.length, 0)
})

test('sin encabezado, 16 KB se miden con el neutro puesto y el error lo dice', async () => {
  const sent = []
  const over = await runLinkTool('link_send', { to: 'a/b/c', text: 'x'.repeat(16_377) }, deps(sent))
  assert.match(over.deny ?? '', /16 KB con el encabezado «MENSAJE».*8 bytes/)
  assert.equal(sent.length, 0)
  const fits = await runLinkTool('link_send', { to: 'a/b/c', text: 'x'.repeat(16_376) }, deps(sent))
  assert.equal(fits.deny, undefined)
  assert.equal(new TextEncoder().encode(sent[0].body).length, 16_384)
})
