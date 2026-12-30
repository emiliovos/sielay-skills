// Wires the pure parts to `$` for one loaded copy of the mod: hub client,
// delivery adapter, inbound handler, poll loop and pairing flow.

import { createHubClient, normalizeHubUrl } from './link-hub-client.js'
import { createDeliveryAdapter } from './link-delivery-adapter.js'
import { recordLaunchMode } from './link-launch-mode.js'
import { createInboundHandler } from './link-inbound-handler.js'
import { createInbox } from './link-inbox.js'
import { createThreads, recordInbound } from './link-threads.js'
import { createPollLoop } from './link-poll-loop.js'
import { parseQuietRule } from './link-quiet-hold.js'
import { createPairingFlow } from './link-pairing.js'
import { pollTurnState, turnStateWantedBy } from './link-turn-state.js'
import { buildSessionPayload, readMode, sessionDir } from './link-session-payload.js'
import { PANE_ID } from './link-state-refs.js'
import { CUENTA_A_EVERY_MS, CUENTA_A_FIRST_MS, checkCuentaA } from './link-cuenta-a.js'
import { afterPoll } from './link-build-hooks.js'
import { restoreModeCarry } from './link-mode-carry.js'

// $.state references: literal plugin/key, declared in each file that uses them.
const STRIP = /** @type {const} */ ({ plugin: 'sielay-link', key: 'strip' })
const OFF = /** @type {const} */ ({ plugin: 'sielay-link', key: 'off' })
const STATUS = /** @type {const} */ ({ plugin: 'sielay-link', key: 'status' })
const PAIRING = /** @type {const} */ ({ plugin: 'sielay-link', key: 'pairing' })
const CONVERSATIONS = /** @type {const} */ ({ plugin: 'sielay-link', key: 'conversations' })
const NOTICE = /** @type {const} */ ({ plugin: 'sielay-link', key: 'notice' })
const THREADS = /** @type {const} */ ({ plugin: 'sielay-link', key: 'threads' })
const CUENTA_A = /** @type {const} */ ({ plugin: 'sielay-link', key: 'cuentaA' })

export const CLIENT_VERSION = '1.6.0'

/** @typedef {import('claude-code').EngineInterface} Engine */
/** @typedef {import('../types/index.js').LinkStatus} LinkStatus */

/**
 * @param {Record<string, unknown>} options the userConfig values
 */
export function createRuntime(options) {
  return {
    options,
    hubUrl: /** @type {string|null} */ (null),
    hubError: /** @type {string|null} */ (null),
    token: '',
    /** @type {LinkStatus['tokenSource']} */
    tokenSource: 'none',
    client: /** @type {import('./link-hub-client.js').HubClient|null} */ (null),
    adapter: /** @type {import('./link-delivery-adapter.js').DeliveryAdapter|null} */ (null),
    handler: /** @type {import('./link-inbound-handler.js').InboundHandler|null} */ (null),
    /** The messages waiting for link_read (compact mode). */
    inbox: /** @type {import('./link-inbox.js').Inbox|null} */ (null),
    /** The thread registry (link-threads.js); one per session, shared by what arrives and what is sent. */
    threads: /** @type {import('./link-threads.js').Threads|null} */ (null),
    loop: /** @type {ReturnType<typeof createPollLoop>|null} */ (null),
    pairing: /** @type {ReturnType<typeof createPairingFlow>|null} */ (null),
    tmux: /** @type {{ name?: string, at: number }} */ ({ at: -Infinity }),
    /** The session name, fixed at the first poll (link-session-payload.js); `/link name` clears it. */
    namePin: /** @type {import('./link-session-payload.js').NamePin|null} */ (null),
    /** The poll loop's last code (link_build_stage's `reason`); null until the first poll. Memory only. */
    loopCode: /** @type {import('./link-poll-loop.js').LoopCode|null} */ (null),
    /** What the poll tells the hub about this client (the loaded plugin version), read once; undefined until then. */
    clientInfo: /** @type {{ plugin_version: string }|null|undefined} */ (undefined),
    /** The session object of the last poll sent, without its build: the goodbye reuses it. */
    lastSession: /** @type {Record<string, unknown>|null} */ (null),
    /** The last mode sample held across a /clear (link-mode-carry.js). */
    modeCarry: /** @type {import('./link-mode-carry.js').ModeCarry|null} */ (null),
    /** The build held across a /clear (link-build-hooks.js). */
    buildCarry: /** @type {import('../types/index.js').LinkBuildState|null} */ (null),
    /** The last invalid build field logged, so it is logged once. */
    buildError: /** @type {string|null} */ (null),
    /** touched_at of the current build the last poll carried, so a call landing mid-poll stays unsent. Memory only. */
    sentTouchedAt: /** @type {number|undefined} */ (undefined),
    /** The discovery line went into this conversation (link-discovery-context.js); memory only, reset on session.end. */
    discoveryAnnounced: false,
    /** The unread-messages line is due at the next prompt (link-discovery-context.js unreadLine): true at start and after /clear, and again when an adoption brings unread. Memory only. */
    unreadNoticeDue: true,
    /** Moves what a dead instance left in its inbox and held list to the live one; set once the inbox exists. */
    adopt: /** @type {((fromId: string, toId: string) => Promise<void>) | null} */ (null),
    /** A main-loop turn is running; memory only, a reload starts as idle and holds at most until the limit. */
    turnRunning: false,
    /** `self.address_prefix` from the last peers answer that carried it; memory only. */
    addressPrefix: /** @type {string|null} */ (null),
    /** The last poll answer said `turn_state_wanted: true` (the owner accepted it, link-turn-state.js); memory only, off until a hub says so. */
    turnStateWanted: false,
  }
}

/** @typedef {ReturnType<typeof createRuntime>} Runtime */

/**
 * Every poll answer sets the turn-state switch anew (link-turn-state.js): an answer
 * without `turn_state_wanted: true` turns it off, it never only turns it on.
 * @param {Runtime} rt @param {unknown} data
 */
export function applyPollAnswer(rt, data) {
  rt.turnStateWanted = turnStateWantedBy(data)
}

/** @param {Engine} $ @param {Partial<LinkStatus>} patch */
export async function patchStatus($, patch) {
  const { value } = await $.state.get(STATUS)
  await $.state.set(STATUS, { loop: 'starting', ...value, ...patch })
}

/** @param {Engine} $ */
export async function tokenFilePath($) {
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE')) || ''
  return home ? `${home.replace(/[\\/]+$/, '')}/.claude/sielay-link/token` : ''
}

/** @param {Engine} $ */
export async function isOff($) {
  if ((await $.env.get('SIELAY_LINK_OFF')) === '1') return true
  const { value = false } = await $.state.get(OFF)
  return value
}

/** SIELAY_LINK_FULL=1: a peer's message enters as the whole card, not as one line read with link_read. @param {Engine} $ */
export async function isFull($) {
  return (await $.env.get('SIELAY_LINK_FULL')) === '1'
}

/** SIELAY_LINK_MINIMAL=1: messages only, no build tools and no discovery line. @param {Engine} $ */
export async function isMinimal($) {
  return (await $.env.get('SIELAY_LINK_MINIMAL')) === '1'
}

/** @param {Engine} $ */
function newThreads($) {
  return createThreads({ get: async () => (await $.state.get(THREADS)).value, set: v => $.state.set(THREADS, v), now: () => $.clock.now() })
}

/**
 * The session's thread registry. startLink makes it with the `$` of session.start, so a
 * tool call (maybe a subagent's) never becomes the registry's `$`; this only covers a call before that.
 * @param {Engine} $ @param {Runtime} rt
 */
export function threadsOf($, rt) {
  return (rt.threads ??= newThreads($))
}

/** @param {Engine} $ @param {Runtime} rt */
export async function sessionPayload($, rt) {
  return (await buildSessionPayload($, rt)).session
}

/**
 * The version of the plugin this session loaded, from its own plugin.json, so the hub can tell which sessions
 * still run an old one. Read once per runtime: a plugin update only takes effect after a restart anyway.
 * @param {Engine} $ @param {Runtime} rt
 */
async function readClientInfo($, rt) {
  if (rt.clientInfo !== undefined) return rt.clientInfo
  try {
    const version = JSON.parse(String(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))).version
    rt.clientInfo = typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version) ? { plugin_version: version } : null
  } catch {
    rt.clientInfo = null   // unreadable: the hub shows the session as having no data
  }
  return rt.clientInfo
}

/**
 * The token in force: a non-empty `userConfig.link_token` wins, else the file.
 * @param {Engine} $ @param {Runtime} rt
 */
async function loadToken($, rt) {
  const fromConfig = typeof rt.options.link_token === 'string' ? rt.options.link_token.trim() : ''
  if (fromConfig) return { token: fromConfig, source: /** @type {const} */ ('config') }
  const path = await tokenFilePath($)
  try {
    if (path && (await $.fs.exists(path))) {
      const text = String(await $.fs.read(path)).trim()
      if (text) return { token: text, source: /** @type {const} */ ('file') }
    }
  } catch {
    // unreadable file: treated as not paired
  }
  return { token: '', source: /** @type {const} */ ('none') }
}

/**
 * Puts a token in force and (re)starts the loop.
 * @param {Engine} $ @param {Runtime} rt @param {string} token @param {LinkStatus['tokenSource']} source
 */
export async function activateToken($, rt, token, source) {
  if (!rt.hubUrl) return
  if (rt.tokenSource === 'config' && source === 'pairing') {
    await $.state.set(NOTICE, 'Hay un link_token en /plugin y ese gana: bórralo ahí para usar el token nuevo.')
    return
  }
  rt.token = token
  rt.tokenSource = source
  // another token may be another owner, who did not accept: off until its hub answers
  rt.turnStateWanted = false
  rt.client = token ? createHubClient($, { hubUrl: rt.hubUrl, token }) : null
  await patchStatus($, { tokenSource: source })
  rt.loopCode = null
  rt.loop?.start()
}

/**
 * After a 401: a token file that changed since this session read it (/up ran in another
 * terminal) is put in force, so an open session follows without /reload-plugins.
 * A `userConfig.link_token` still wins, as in loadToken.
 * @param {Engine} $ @param {Runtime} rt @returns {Promise<boolean>} whether a newer token was activated
 */
async function adoptNewerToken($, rt) {
  if (rt.tokenSource === 'config') return false
  const { token, source } = await loadToken($, rt)
  if (source !== 'file' || !token || token === rt.token) return false
  await activateToken($, rt, token, 'file')
  return true
}

/**
 * Called once per loaded copy from `session.start`.
 * @param {Engine} $ @param {Runtime} rt
 */
export async function startLink($, rt) {
  rt.loopCode = null
  try {
    rt.hubUrl = normalizeHubUrl(rt.options.hub_url)
  } catch (err) {
    rt.hubError = err instanceof Error ? err.message : String(err)
    await patchStatus($, { loop: 'error', detail: `hub_url rechazado: ${rt.hubError}` })
    return
  }
  const adapter = createDeliveryAdapter($, { helperPath: `${$.plugin.root}/scripts/sielay-link-socket-write.mjs` })
  rt.adapter = adapter
  const mode = await adapter.detect()
  await recordLaunchMode($, adapter) // before the first poll, so the hub sees the mode at once
  if (mode === 'prompt') $.ui.toast('sielay-link: sin Node en el PATH, los mensajes llegan como prompt (modo respaldo).')

  const store = { get: (/** @type {string} */ key) => $.store.get(key), set: (/** @type {string} */ key, /** @type {unknown} */ value) => $.store.set(key, value) }
  rt.inbox = createInbox(store, () => $.clock.now())
  rt.threads = newThreads($)
  rt.handler = createInboundHandler({
    store,
    inbox: rt.inbox,
    onInbound: (d, opts) => recordInbound(threadsOf($, rt), d, opts),
    compact: async () => !(await isFull($)),
    adapter,
    readMode: async () => (await restoreModeCarry($, rt), readMode($, adapter)),
    onStrip: async items => void (await $.state.set(STRIP, items)),
    onConversation: async d => {
      const address = d.from?.address
      if (!address) return
      const { value = {} } = await $.state.get(CONVERSATIONS)
      if (value[d.conversation_id] !== address) await $.state.set(CONVERSATIONS, { ...value, [d.conversation_id]: address })
    },
    log: msg => $.ui.log(`sielay-link: ${msg}`),
    show: line => $.ui.log(line),
    quietRule: async () => parseQuietRule(await $.env.get('SIELAY_LINK_QUIET_HEADERS'), await $.env.get('SIELAY_LINK_QUIET_MAX_MIN')),
    isBusy: () => rt.turnRunning,
    now: () => $.clock.now(),
  })
  rt.adopt = async (fromId, toId) => {
    const inbox = rt.inbox
    const handler = rt.handler
    // not ready: throw so adoptOrphans keeps the record and the mailboxes for the next poll
    if (!inbox || !handler) throw new Error('inbox not ready')
    // the dedupe first: a redelivery between two of these steps must not run twice
    await handler.adoptSeen(fromId, toId)
    await handler.adoptPending(fromId, toId)
    if ((await inbox.adopt(fromId, toId)) > 0) rt.unreadNoticeDue = true
    await handler.adoptHeld(fromId, toId)
  }
  rt.loop = createPollLoop({
    schedule: (ms, fn) => void $.clock.after(ms, fn),
    getClient: () => rt.client,
    buildSession: async () => {
      const built = await buildSessionPayload($, rt, { withBuild: true })
      await patchStatus($, { name: built.session.name, nameSource: built.nameSource })
      const { build: _build, open_builds: _open, ...identity } = built.session
      rt.lastSession = identity
      const turnState = rt.turnStateWanted ? await pollTurnState($) : undefined
      return turnState ? { ...built.session, turn_state: turnState } : built.session
    },
    onAnswer: data => applyPollAnswer(rt, data),
    onPolled: session => afterPoll($, rt, session),
    handler: rt.handler,
    isOff: () => isOff($),
    onUnauthorized: () => adoptNewerToken($, rt),
    onStatus: (loop, detail, code) => {
      rt.loopCode = code
      return patchStatus($, { loop, detail })
    },
    onSession: s => patchStatus($, { address: s.address, name: s.name_assigned }),
    clientInfo: () => readClientInfo($, rt),
  })
  rt.pairing = createPairingFlow({
    makeClient: () => createHubClient($, { hubUrl: rt.hubUrl, token: '' }),
    schedule: (ms, fn) => void $.clock.after(ms, fn),
    now: () => $.clock.now(),
    setView: async view => {
      await $.state.set(PAIRING, view)
      await $.ui.open({ id: PANE_ID, title: 'sielay-link' })
    },
    writeTokenFile: async token => {
      const path = await tokenFilePath($)
      if (!path) throw new Error('no HOME')
      await adapter.writeTokenFile(path, token)
    },
    onToken: token => activateToken($, rt, token, 'pairing'),
    hostname: () => adapter.hostname(),
    clientVersion: CLIENT_VERSION,
    tokenPath: '~/.claude/sielay-link/token',
  })

  const { token, source } = await loadToken($, rt)
  await patchStatus($, { hub: rt.hubUrl, adapter: mode, tokenSource: source, loop: token ? 'starting' : 'unpaired' })
  await activateToken($, rt, token, source)
  scheduleCuentaA($, rt, CUENTA_A_FIRST_MS)
}

/**
 * The account-A check (link-cuenta-a.js), out of the start-up path: first after a minute, then every half hour.
 * Without a hub client yet (unpaired) the round is skipped.
 * @param {Engine} $ @param {Runtime} rt @param {number} ms
 */
function scheduleCuentaA($, rt, ms) {
  void $.clock.after(ms, async () => {
    try {
      const client = rt.client
      const adapter = rt.adapter
      if (client && adapter) {
        await checkCuentaA({
          offSwitch: () => $.env.get('SIELAY_LINK_CUENTA_A_OFF'),
          entrypoint: () => $.env.get('CLAUDE_CODE_ENTRYPOINT'),
          readLogin: () => adapter.claudeLogin(),
          cuentaA: body => client.cuentaA(body),
          send: body => client.send(body),
          session: () => sessionPayload($, rt),
          // La carpeta del proyecto, no la viva del shell: un `cd` no debe repetir la ALERTA.
          cwd: () => sessionDir($),
          setBand: async line => void (await $.state.set(CUENTA_A, line)),
          setStatus: estado => patchStatus($, { cuentaA: estado }),
          alerted: { get: address => $.store.get(`cuentaA.alerted.${address}`), set: (address, mark) => $.store.set(`cuentaA.alerted.${address}`, mark) },
          newId: () => crypto.randomUUID(),
          now: () => $.clock.now(),
        })
      }
    } catch (err) {
      $.ui.log(`sielay-link: aviso de la cuenta A falló: ${err instanceof Error ? err.message : String(err)}`)
    }
    scheduleCuentaA($, rt, CUENTA_A_EVERY_MS)
  })
}

/**
 * The context a strip decision needs (session payload re-read at press time).
 * @param {Engine} $ @param {Runtime} rt @param {string} id
 */
export async function decisionContext($, rt, id) {
  const client = rt.client
  if (!client) throw new Error('sin token: corre /link pair <slot>')
  const session = await sessionPayload($, rt)
  return {
    instanceId: session.instance_id,
    /** @param {'accepted'|'rejected'} decision */
    decide: (decision) => client.decide({ session, id, decision }),
    /** @param {import('./link-inbound-handler.js').Ack} a */
    ack: (a) => client.ack({ session, ack: [a] }),
  }
}
