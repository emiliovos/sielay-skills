// The tools the model gets: link_send, link_reply, link_peers, and
// link_build_stage, which only reports a build's progress (link-build-tool.js).
// There is deliberately no tool to decide, accept or release a message: only a
// person at the terminal (strip) or an admin with 2FA (dashboard) can.
// Pure (no `$`): the mod passes the hub client and session readers in.

import { normalizeName } from './link-session-name-resolution.js'
import { neutralizeBody } from './link-inbound-framing.js'
import { runBuildTool } from './link-build-tool.js'
import { watchBody } from './link-watch-tool.js'
import { runCloseTool } from './link-close-tool.js'
import { runStateTool } from './link-state-tool.js'
import { runReadTool } from './link-read-tool.js'
import { LINK_TOOL_SPECS, MAX_RECIPIENTS } from './link-tool-specs.js'
import { ownAddress, selfPrefixOf } from './link-discovery-context.js'
import { ADDRESS } from './link-tool-address.js'
import { CODE_MESSAGES, describeHubError, truncatedConversation, unresolvedReply, closedConversationNote, peersText, sendAnswer, resultLine } from './link-tool-messages.js'
import { NEUTRAL_HEADER, parseSendHeaders, applySendHeader } from './link-send-headers.js'
import { sendWithRetry } from './link-send-retry.js'

export { describeHubError, closedConversationNote, LINK_TOOL_SPECS }

const MAX_BODY_BYTES = 16 * 1024
/** The hub's conversation ids are UUIDs. */
const CONV_ID_LENGTH = 36
/** Fewer characters than a UUID's first group say too little about which conversation it is. */
const MIN_CUT_ID = 8


/** @param {unknown} raw @returns {string} the address normalized, or '' */
const toAddress = raw => (typeof raw === 'string' ? raw.split('/').map(normalizeName).join('/') : '')

/**
 * @param {unknown} text
 * @returns {string|null} an error, or null when valid
 */
function checkText(text) {
  if (typeof text !== 'string' || text.trim() === '') return 'El texto no puede ir vacío.'
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return CODE_MESSAGES.too_large ?? 'too large'
  return null
}

const ATTACHMENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/

/**
 * @param {unknown} a
 * @returns {{ name: string, text: string } | null | string} the attachment, null when absent, or an error
 */
function checkAttachment(a) {
  if (a === undefined) return null
  const o = /** @type {{ name?: unknown, text?: unknown }} */ (a ?? {})
  if (typeof o.name !== 'string' || !ATTACHMENT_NAME.test(o.name)) return 'El adjunto necesita un nombre simple (letras, números, punto, guion).'
  if (typeof o.text !== 'string' || o.text === '') return 'El adjunto va vacío.'
  if (new TextEncoder().encode(o.text).length > 64 * 1024) return 'El adjunto pasa de 64 KB.'
  return { name: o.name, text: o.text }
}

/**
 * @param {unknown} id
 * @returns {id is string}
 */
function isConvId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9-]{1,100}$/.test(id)
}

/**
 * The whole id behind one cut when copied, only if a single conversation of this session starts
 * with it. In any doubt the id comes back as it was given.
 * @param {string} id
 * @param {Record<string, string>} known this session's conversations and their peers
 * @param {string} [peer] when given, the conversation must also be with this address
 * @returns {string}
 */
export function completeConversation(id, known, peer) {
  if (id.length < MIN_CUT_ID || id.length >= CONV_ID_LENGTH || Object.hasOwn(known, id)) return id
  const matches = Object.keys(known).filter(k => k.length === CONV_ID_LENGTH && k.startsWith(id))
  return matches.length === 1 && (peer === undefined || known[matches[0]] === peer) ? matches[0] : id
}

/**
 * @typedef {{
 *   client: { origin?: string, send: (b: object) => Promise<any>, peers: (o?: { onlineOnly?: boolean }) => Promise<any>, watch?: (b: object) => Promise<any>, closeSession?: (b: object) => Promise<any>, writeState?: (b: object) => Promise<any>, readState?: (b: object) => Promise<any> } | null,
 *   sessionRepo?: () => Promise<string|null|undefined>,
 *   sessionFrom: () => Promise<Record<string, unknown>>,
 *   conversationPeer: (id: string) => Promise<string|undefined>,
 *   conversations?: () => Promise<Record<string, string>>,
 *   rememberConversation: (id: string, address: string) => Promise<void>,
 *   newId: () => string,
 *   sleep?: (ms: number) => Promise<unknown>,
 *   random?: () => number,
 *   selfAddress: () => Promise<unknown>,
 *   notePrefix?: (prefix: string) => void,
 *   sendHeaders?: string | null,
 *   build?: import('./link-build-tool.js').BuildToolDeps,
 *   read?: import('./link-read-tool.js').ReadToolDeps,
 *   onSent?: (sent: { conv: string, to: string, end?: boolean, gate?: unknown, turn?: unknown, closed?: { by?: unknown, reason?: unknown } }) => Promise<unknown>,
 * }} ToolDeps
 * @typedef {{ deny: string, result?: undefined } | { result: string, deny?: undefined }} ToolAnswer
 */

/**
 * A plugin tool's result must be text (or content blocks): the hub's answer goes back as JSON text
 * (link_watch); link_peers, link_close, link_state, link_send and link_reply answer in short lines instead.
 * @param {unknown} value
 * @returns {string}
 */
function asText(value) {
  return JSON.stringify(value ?? {}, null, 2)
}

/**
 * @param {string} name tool name without the mcp prefix
 * @param {Record<string, unknown>} input
 * @param {ToolDeps} deps
 * @returns {Promise<ToolAnswer>}
 */
export async function runLinkTool(name, input, deps) {
  if (name === 'link_build_stage') {
    if (!deps.build) return { deny: 'link_build_stage no está disponible en esta sesión.' }
    return runBuildTool(input, deps.build)
  }
  if (name === 'link_read') {
    if (!deps.read) return { deny: 'link_read no está disponible en esta sesión.' }
    return runReadTool(input, deps.read)
  }
  if (!['link_send', 'link_reply', 'link_peers', 'link_watch', 'link_close', 'link_state'].includes(name)) return { deny: `herramienta desconocida: ${name}` }
  if (!deps.client) return { deny: 'sielay-link no está emparejado en esta máquina: corre /link pair <slot> (el slot lo crea un admin).' }
  /** The conversation and peer of a single send once known: a 409 needs them to mark the refusal. @type {{ conv?: string, to?: string }} */
  const sending = {}
  /** The rows fall back to a plain line if the registry fails; the send itself already happened. @param {Parameters<NonNullable<ToolDeps['onSent']>>[0]} sent */
  const noteSent = async sent => { try { await deps.onSent?.(sent) } catch { /* no mark: the row is drawn without a number */ } }
  try {
    if (name === 'link_watch') {
      const client = deps.client
      if (!client.watch) return { deny: 'Este cliente no sabe vigilar ramas.' }
      const w = await watchBody(input, { watch: client.watch, session: deps.sessionFrom, sessionRepo: deps.sessionRepo ?? (async () => null) })
      if (w.error !== undefined) return { deny: w.error }
      return { result: asText(await client.watch(w.body)) }
    }
    if (name === 'link_state') return await runStateTool(input, { writeState: deps.client.writeState, readState: deps.client.readState, session: deps.sessionFrom })
    if (name === 'link_close') return await runCloseTool(input, { closeSession: deps.client.closeSession, session: deps.sessionFrom, toAddress })
    if (name === 'link_peers') {
      if (input.online_only !== undefined && typeof input.online_only !== 'boolean') return { deny: 'online_only debe ser true o false.' }
      if (input.machine !== undefined && typeof input.machine !== 'string') return { deny: 'machine debe ser texto.' }
      const answer = await deps.client.peers({ onlineOnly: input.online_only !== false })
      const peers = Array.isArray(answer?.peers) ? answer.peers : []
      const prefix = selfPrefixOf(answer)
      if (prefix) deps.notePrefix?.(prefix)
      const tu_direccion = await ownAddress({
        address: await deps.selfAddress(),
        addressPrefix: prefix,
        sessionName: async () => (await deps.sessionFrom()).name,
      })
      /** @param {Record<string, unknown>} p */
      const clean = p => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, typeof v === 'string' ? neutralizeBody(v).slice(0, 200) : v]))
      return { result: peersText(tu_direccion, peers.map(clean), input.machine) }
    }

    const textError = checkText(input.text)
    if (textError) return { deny: textError }
    // link_send never refuses a missing header: it goes out with the neutral one and the sender is told.
    // It refuses only a DECISIÓN without its number, which the checkpoint's brake would not see.
    const { text, notice, deny } = name === 'link_send'
      ? applySendHeader(String(input.text), parseSendHeaders(deps.sendHeaders, { builtIn: true }))
      : { text: input.text, notice: null, deny: undefined }
    if (deny) return { deny }
    const withNotice = (/** @type {string} */ r) => (notice ? `${r}\n${notice}` : r)
    if (text !== input.text && checkText(text)) {
      const added = new TextEncoder().encode(text).length - new TextEncoder().encode(String(input.text)).length
      return { deny: `El mensaje pasa de 16 KB con el encabezado «${NEUTRAL_HEADER}» que se le agregó (${added} bytes) porque la primera línea no traía uno. Ponle tu encabezado o recórtalo.` }
    }
    const attachment = checkAttachment(input.attachment)
    if (typeof attachment === 'string') return { deny: attachment }
    /** @type {Record<string, unknown>} */
    const body = { from: await deps.sessionFrom() }

    if (name === 'link_send' && Array.isArray(input.to)) {
      if (input.conversation !== undefined) return { deny: 'Con varios destinatarios no va conversation: cada uno abre la suya.' }
      const to = [...new Set(input.to.map(toAddress))]
      if (to.length === 0 || to.length > MAX_RECIPIENTS) return { deny: `Pon entre 1 y ${MAX_RECIPIENTS} direcciones.` }
      const bad = to.find(a => !ADDRESS.test(a))
      if (bad !== undefined) return { deny: 'Cada dirección debe ser persona/máquina/sesión (mira link_peers).' }
      const sent = await sendWithRetry(deps.client.send, { ...body, to, client_msg_id: deps.newId(), body: text, ...(attachment ? { attachment } : {}) }, deps)
      const results = Array.isArray(sent?.results) ? sent.results : []
      for (const r of results) {
        if (r?.ok === true && typeof r.conversation_id === 'string' && typeof r.to === 'string') await deps.rememberConversation(r.conversation_id, r.to)
      }
      return { result: withNotice(results.length > 0 ? results.map(r => resultLine(r, deps.client?.origin)).join('\n') : 'El hub no devolvió resultados.') }
    }

    if (name === 'link_send') {
      const to = toAddress(input.to)
      if (!ADDRESS.test(to)) return { deny: 'La dirección debe ser persona/máquina/sesión (mira link_peers).' }
      if (input.conversation !== undefined && !isConvId(input.conversation)) return { deny: 'conversation no es un id válido.' }
      body.to = to
      if (input.conversation !== undefined) body.conversation_id = completeConversation(input.conversation, (await deps.conversations?.()) ?? {}, to)
    } else {
      if (!isConvId(input.conversation)) return { deny: 'conversation no es un id válido.' }
      // A /clear or a restart empties $.state: without the peer, `to` is left out and the hub
      // resolves the other member of the conversation.
      const conv = completeConversation(input.conversation, (await deps.conversations?.()) ?? {})
      const to = await deps.conversationPeer(conv)
      if (!to && conv.length < CONV_ID_LENGTH) return { deny: truncatedConversation(conv) }
      if (to) body.to = to
      body.conversation_id = conv
    }
    sending.conv = typeof body.conversation_id === 'string' ? body.conversation_id : undefined
    sending.to = typeof body.to === 'string' ? body.to : undefined
    body.client_msg_id = deps.newId()
    body.body = text
    if (attachment) body.attachment = attachment
    if (name === 'link_reply' && input.end === true) body.end = true

    const sent = await sendWithRetry(deps.client.send, body, deps)
    // Without a local peer only the hub can name the destination; if it does not, nothing is remembered or marked.
    const to = sending.to ?? (typeof sent?.to === 'string' && ADDRESS.test(sent.to) ? sent.to : undefined)
    if (to && typeof sent?.conversation_id === 'string') {
      await deps.rememberConversation(sent.conversation_id, to)
      await noteSent({ conv: sent.conversation_id, to, end: body.end === true, gate: sent.gate, turn: sent.turn })
    }
    return { result: withNotice(sendAnswer(sent, to ?? 'la otra sesión', deps.client?.origin)) }
  } catch (err) {
    const e = /** @type {{ code?: string, field?: string, closedBy?: string, closedReason?: string }} */ (err ?? {})
    if (e.code === 'conversation_closed') {
      if (sending.conv && sending.to) await noteSent({ conv: sending.conv, to: sending.to, closed: { by: e.closedBy, reason: e.closedReason } })
      return { result: closedConversationNote(e) }
    }
    // A link_reply sent without `to`: an old hub refuses `to`, a current one a conversation this session is not in.
    if (name === 'link_reply' && sending.conv && !sending.to && e.code === 'invalid' && (e.field === 'to' || e.field === 'conversation_id')) {
      return { deny: unresolvedReply(sending.conv) }
    }
    return { deny: describeHubError(err, sending.to) }
  }
}

