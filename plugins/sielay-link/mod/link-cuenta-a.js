// Aviso de «sesión de trabajo en la cuenta A». Fuera del arranque, y luego cada
// media hora, la sesión lee su login de Claude (por el adaptador, la única
// frontera de procesos), saca la huella de la cuenta en memoria y le pregunta al
// hub si es la cuenta con la letra A. El orgId y el email nunca se imprimen ni
// salen de la máquina: solo la huella, la misma de claude_accounts en el hub.
//
// Si el hub contesta `cuenta_a`: una línea en la franja y UNA ALERTA a la
// dirección que el hub devuelve, por (dirección, cuenta, carpeta del proyecto);
// se repite si algo de eso cambia o si pasó más de un día sin ver la sesión en la
// A (una recaída semanas después vuelve a avisar). Un hub viejo contesta 404 y la
// sesión calla.
// Solo avisa en la terminal (CLAUDE_CODE_ENTRYPOINT=cli); SIELAY_LINK_CUENTA_A_OFF=1 lo apaga aquí.

export const CUENTA_A_FIRST_MS = 60_000
export const CUENTA_A_EVERY_MS = 30 * 60_000
/** Sin ver la sesión en la A por más de esto, la siguiente vez vuelve a avisar. */
export const CUENTA_A_REALERT_MS = 24 * 60 * 60_000

const ADDRESS = /^[a-z0-9][a-z0-9._-]{0,63}\/[a-z0-9][a-z0-9._-]{0,63}\/[a-z0-9][a-z0-9._~-]{0,63}$/

/**
 * sha256(orgId + "\n" + email en minúsculas), primeros 32 hex; null sin los dos.
 * @param {{ orgId?: unknown, email?: unknown } | null | undefined} login
 * @returns {Promise<string|null>}
 */
export async function accountKey(login) {
  const org = typeof login?.orgId === 'string' ? login.orgId : ''
  const email = typeof login?.email === 'string' ? login.email : ''
  if (!org || !email.includes('@')) return null
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${org}\n${email.toLowerCase()}`))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('').slice(0, 32)
}

/** @param {string} address */
export const bandLine = address => `Sesión de trabajo en la cuenta A (${address}): pásala a la cuenta de trabajo.`

/** @param {string} address @param {string} cwd */
export const alertBody = (address, cwd) =>
  `ALERTA\nSesión de trabajo en la cuenta A: ${address}\nCarpeta: ${cwd}\nNo está exceptuada; pásala a la cuenta de trabajo.`

/**
 * @typedef {{
 *   offSwitch: () => Promise<string|undefined>,
 *   entrypoint: () => Promise<string|undefined>,
 *   readLogin: () => Promise<{ orgId?: string, email?: string } | null>,
 *   cuentaA: (body: { session: Record<string, unknown>, account_key: string }) => Promise<any>,
 *   send: (body: Record<string, unknown>) => Promise<unknown>,
 *   session: () => Promise<Record<string, unknown>>,
 *   cwd: () => Promise<string>,
 *   setBand: (line: string|null) => Promise<void>,
 *   setStatus: (estado: string) => Promise<void>,
 *   alerted: { get: (address: string) => Promise<unknown>, set: (address: string, mark: string) => Promise<void> },
 *   newId: () => string,
 *   now: () => number,
 * }} CuentaADeps
 */

/**
 * Una vuelta del chequeo; devuelve lo que pasó (para el panel y las pruebas).
 * @param {CuentaADeps} deps
 * @returns {Promise<string>}
 */
export async function checkCuentaA(deps) {
  const done = async (/** @type {string} */ estado, /** @type {string|null} */ line = null) => {
    await deps.setBand(line)
    await deps.setStatus(estado)
    return estado
  }
  if ((await deps.offSwitch()) === '1') return done('apagado_local')
  if ((await deps.entrypoint()) !== 'cli') return done('no_terminal')
  const key = await accountKey(await deps.readLogin())
  if (!key) return done('sin_login')
  const session = await deps.session()
  let r
  try {
    r = await deps.cuentaA({ session, account_key: key })
  } catch (err) {
    // A hub without the route (404) stays quiet; any other failure is tried again on the next round.
    return done(/** @type {any} */ (err)?.status === 404 ? 'hub_sin_ruta' : 'error')
  }
  const estado = typeof r?.estado === 'string' ? r.estado.slice(0, 32) : 'invalido'
  if (estado !== 'cuenta_a') return done(estado)
  const address = typeof r.address === 'string' && ADDRESS.test(r.address) ? r.address : null
  const to = typeof r.alerta_a === 'string' && ADDRESS.test(r.alerta_a) ? r.alerta_a : null
  if (!address || !to) return done('invalido')
  await done('cuenta_a', bandLine(address))
  const cwd = String(await deps.cwd()).slice(0, 300)
  const mark = `${key}\n${to}\n${cwd}`
  // Lo guardado es la marca y, en su última línea, la última vez que se vio la sesión en la A.
  const now = deps.now()
  const prev = String((await deps.alerted.get(address)) ?? '')
  const cut = prev.lastIndexOf('\n')
  const seenMs = Number(prev.slice(cut + 1))
  if (cut > 0 && prev.slice(0, cut) === mark && Number.isFinite(seenMs) && now - seenMs <= CUENTA_A_REALERT_MS) {
    await deps.alerted.set(address, `${mark}\n${now}`)
    return 'cuenta_a'
  }
  await deps.send({ from: session, to, client_msg_id: deps.newId(), body: alertBody(address, cwd) })
  await deps.alerted.set(address, `${mark}\n${now}`)
  return 'alertada'
}
