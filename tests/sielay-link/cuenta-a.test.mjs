import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { CUENTA_A_REALERT_MS, accountKey, alertBody, bandLine, checkCuentaA } from '../../plugins/sielay-link/mod/link-cuenta-a.js'
import { sessionDir } from '../../plugins/sielay-link/mod/link-session-payload.js'
import { createDeliveryAdapter } from '../../plugins/sielay-link/mod/link-delivery-adapter.js'

const LOGIN = { orgId: 'org-synthetic-1', email: 'Persona@Example.test' }
const ADDR = 'emilio/vps-sielay/sielay-3'
const TO = 'emilio/vps-sielay/coordinador'

/** Deps with a fake hub that answers `answer` and records what it is sent. */
function deps({ answer = { address: ADDR, estado: 'cuenta_a', alerta_a: TO }, env = { CLAUDE_CODE_ENTRYPOINT: 'cli' }, login = LOGIN, cwd = '/home/x/repo' } = {}) {
  const calls = { cuentaA: [], send: [], band: [], status: [] }
  const marks = new Map()
  const clock = { ms: 1_000_000 }
  const d = {
    offSwitch: async () => env.SIELAY_LINK_CUENTA_A_OFF,
    entrypoint: async () => env.CLAUDE_CODE_ENTRYPOINT,
    readLogin: async () => login,
    cuentaA: async body => {
      calls.cuentaA.push(body)
      if (answer instanceof Error) throw answer
      return answer
    },
    send: async body => void calls.send.push(body),
    session: async () => ({ name: 'sielay-3', instance_id: 'i', cwd_hash: 'h' }),
    cwd: async () => cwd,
    setBand: async line => void calls.band.push(line),
    setStatus: async estado => void calls.status.push(estado),
    alerted: { get: async a => marks.get(a), set: async (a, m) => void marks.set(a, m) },
    newId: () => 'id-1',
    now: () => clock.ms,
  }
  return { d, calls, clock }
}

test('accountKey es la huella del hub: sha256(orgId\\nemail en minúsculas), 32 hex', async () => {
  const want = createHash('sha256').update(`${LOGIN.orgId}\n${LOGIN.email.toLowerCase()}`).digest('hex').slice(0, 32)
  assert.equal(await accountKey(LOGIN), want)
  assert.equal(await accountKey({ orgId: 'x' }), null)
  assert.equal(await accountKey(null), null)
})

test('en la cuenta A: línea en la franja y una sola ALERTA a la dirección del hub', async () => {
  const { d, calls } = deps()
  assert.equal(await checkCuentaA(d), 'alertada')
  assert.equal(calls.cuentaA[0].account_key, await accountKey(LOGIN))
  assert.deepEqual(Object.keys(calls.cuentaA[0]).sort(), ['account_key', 'session'])
  assert.deepEqual(calls.band, [bandLine(ADDR)])
  assert.equal(calls.send.length, 1)
  assert.equal(calls.send[0].to, TO)
  assert.equal(calls.send[0].body, alertBody(ADDR, '/home/x/repo'))
  assert.ok(calls.send[0].body.startsWith('ALERTA\n'))
  // Nothing of the login leaves the machine.
  const out = JSON.stringify([calls.cuentaA, calls.send])
  assert.ok(!out.includes(LOGIN.orgId) && !out.toLowerCase().includes(LOGIN.email.toLowerCase()))

  assert.equal(await checkCuentaA(d), 'cuenta_a')
  assert.equal(calls.send.length, 1, 'the same session, account and folder alert once')
})

test('si cambia la carpeta, vuelve a avisar', async () => {
  const first = deps()
  await checkCuentaA(first.d)
  first.d.cwd = async () => '/home/x/otra'
  assert.equal(await checkCuentaA(first.d), 'alertada')
  assert.equal(first.calls.send.length, 2)
})

test('un cd del shell no repite la ALERTA: la carpeta es la del proyecto (root), no la viva', async () => {
  const shell = { dir: '/home/x/repo' }
  const $ = { session: { root: async () => '/home/x/repo', cwd: async () => shell.dir } }
  const { d, calls } = deps()
  d.cwd = () => sessionDir($)
  assert.equal(await checkCuentaA(d), 'alertada')
  shell.dir = '/home/x/repo/scripts'
  assert.equal(await checkCuentaA(d), 'cuenta_a')
  assert.equal(calls.send.length, 1)
})

test('sigue en la A sin pausa: no repite; tras más de un día sin verla, vuelve a avisar', async () => {
  const { d, calls, clock } = deps()
  await checkCuentaA(d)
  // Cada vuelta en la A renueva la hora: días seguidos de vueltas no repiten.
  for (let i = 0; i < 60; i++) {
    clock.ms += 30 * 60_000
    assert.equal(await checkCuentaA(d), 'cuenta_a')
  }
  assert.equal(calls.send.length, 1)
  // Una recaída: la sesión pasó a otra cuenta y vuelve a la A días después.
  clock.ms += CUENTA_A_REALERT_MS + 1
  assert.equal(await checkCuentaA(d), 'alertada')
  assert.equal(calls.send.length, 2)
})

test('otra cuenta, sin cuenta A, exceptuada o apagado: sin línea y sin ALERTA, con el estado visible', async () => {
  for (const estado of ['otra_cuenta', 'sin_cuenta_a', 'exceptuada', 'apagado']) {
    const { d, calls } = deps({ answer: { address: ADDR, estado } })
    assert.equal(await checkCuentaA(d), estado)
    assert.deepEqual(calls.band, [null])
    assert.deepEqual(calls.status, [estado])
    assert.equal(calls.send.length, 0)
  }
})

test('un hub viejo (404) calla; el interruptor local y fuera de la terminal no preguntan', async () => {
  const old = deps({ answer: Object.assign(new Error('hub answered 404'), { status: 404 }) })
  assert.equal(await checkCuentaA(old.d), 'hub_sin_ruta')
  assert.equal(old.calls.send.length, 0)

  const off = deps({ env: { CLAUDE_CODE_ENTRYPOINT: 'cli', SIELAY_LINK_CUENTA_A_OFF: '1' } })
  assert.equal(await checkCuentaA(off.d), 'apagado_local')
  assert.equal(off.calls.cuentaA.length, 0)

  const app = deps({ env: { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' } })
  assert.equal(await checkCuentaA(app.d), 'no_terminal')
  assert.equal(app.calls.cuentaA.length, 0)

  const noLogin = deps({ login: null })
  assert.equal(await checkCuentaA(noLogin.d), 'sin_login')
  assert.equal(noLogin.calls.cuentaA.length, 0)
})

test('una respuesta con una dirección rara no avisa', async () => {
  const { d, calls } = deps({ answer: { address: 'no es dirección', estado: 'cuenta_a', alerta_a: TO } })
  assert.equal(await checkCuentaA(d), 'invalido')
  assert.equal(calls.send.length, 0)
})

test('claudeLogin corre claude auth status --json y deja solo orgId y email', async () => {
  const seen = []
  const run = async argv => {
    seen.push(argv)
    return { exitCode: 0, stdout: JSON.stringify({ loggedIn: true, ...LOGIN, subscriptionType: 'max' }), stderr: '' }
  }
  const adapter = createDeliveryAdapter({ process: { run }, prompt: { submit: async () => {} } }, { helperPath: '/x' })
  assert.deepEqual(await adapter.claudeLogin(), LOGIN)
  assert.deepEqual(seen[0], ['claude', 'auth', 'status', '--json'])

  const out = createDeliveryAdapter({ process: { run: async () => ({ exitCode: 0, stdout: '{"loggedIn":false}', stderr: '' }) }, prompt: { submit: async () => {} } }, { helperPath: '/x' })
  assert.equal(await out.claudeLogin(), null)
  const broken = createDeliveryAdapter({ process: { run: async () => { throw new Error('ENOENT') } }, prompt: { submit: async () => {} } }, { helperPath: '/x' })
  assert.equal(await broken.claudeLogin(), null)
})
