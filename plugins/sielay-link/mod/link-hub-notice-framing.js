// Hub notices (the poll's `notices`): a repo this session works in started or
// finished a merge, CI ended on a branch it watches (link_watch), a message
// it sent has gone unread for 20 min or expired in the receiver's strip, messages are held inside
// an agreement between two people, something changed in a build it
// coordinates (answered, in main, adopted, closed), or an authorization now
// names it (a hint: only authorization_check verifies it). They
// reach the model as a short card that says it is the hub, not a person nor
// another session. Every value is the hub's, already validated there, and is
// still neutralized here. Pure.

import { isAddress } from './link-discovery-context.js'
import { neutralizeBody } from './link-inbound-framing.js'

/** @param {unknown} v @param {number} [max] */
const clean = (v, max = 200) => neutralizeBody(typeof v === 'string' || typeof v === 'number' ? String(v) : '').replace(/\s+/g, ' ').trim().slice(0, max)

/**
 * @typedef {{ id: string, kind: string, payload: Record<string, unknown>, created_at?: string }} HubNotice
 */

/**
 * True for a notice the client can show.
 * @param {unknown} n
 * @returns {n is HubNotice}
 */
export function isHubNotice(n) {
  if (n === null || typeof n !== 'object') return false
  const o = /** @type {Record<string, unknown>} */ (n)
  return typeof o.id === 'string' && typeof o.kind === 'string' && o.payload !== null && typeof o.payload === 'object'
}

/** @param {Record<string, unknown>} p @param {string} verb */
function repoLine(p, verb) {
  const files = Array.isArray(p.files) ? p.files.map(f => clean(f, 120)).filter(Boolean) : []
  const total = Number.isInteger(p.files_total) ? /** @type {number} */ (p.files_total) : files.length
  const sha = p.sha ? ` (${clean(p.sha, 12)})` : ''
  const list = files.length ? ` Archivos: ${files.slice(0, 10).join(', ')}${total > 10 ? ` y ${total - 10} más` : ''}.` : ''
  return `${verb} PR #${clean(p.pr, 10)} en ${clean(p.repo, 120)}${sha}.${list}`
}

/**
 * A /builds notice: null when a number the text needs is not an integer.
 * @param {string} kind @param {Record<string, unknown>} p
 * @returns {string|null|undefined} undefined when the kind is not a build one
 */
function buildLine(kind, p) {
  const id = clean(p.build_id, 80)
  if (kind === 'build_answered') {
    if (!Number.isInteger(p.num) || !Number.isInteger(p.reply_num)) return null
    return `Ya respondieron en el buzón ${clean(p.buzon, 60)}: la entrada #${p.reply_num} contesta la #${p.num} que esperaba tu build ${id}. ` +
      'Léela con comms_read y sigue; si era lo que te bloqueaba, reporta el build con link_build_stage para quitar la espera.'
  }
  if (kind === 'build_in_main') {
    return `El trabajo de tu build ${id} ya está en la rama principal (${clean(p.ref, 60)}). ` +
      'Si no te queda nada (deploy, cierre), ciérralo con link_build_stage status done.'
  }
  if (kind === 'build_adopted') {
    return `Un admin te pasó el papel de coordinador del build ${id}. Desde ahora tus reportes con link_build_stage y role coordinator ` +
      'mandan en ese build; revisa su estado con builds_status antes de seguir.'
  }
  if (kind === 'build_closed') {
    if (p.closed_by === 'hub') {
      return `El hub cerró tu build ${id} (${clean(p.outcome, 20)}) por su cuenta. Manda la retro y detén el trabajo: ` +
        'link_build_stage con role coordinator, status done y retro; se acepta una sola vez y el hub ignora lo demás. ' +
        'Si sigue habiendo trabajo, repórtalo con otro build_id.'
    }
    const by = clean(p.absorbed_by, 80)
    const absorbed = by ? `, absorbido por ${by}` : ''
    return `Un admin cerró tu build ${id} (${clean(p.outcome, 20)})${absorbed}. El hub ignora los reportes nuevos de ese build: ` +
      'deja de trabajar en él y, si sigue habiendo trabajo, repórtalo con otro build_id.'
  }
  if (kind === 'build_no_project') {
    return id
      ? `Tu build ${id} sale en /builds como «Sin proyecto». En tu próximo link_build_stage di de qué proyecto es con [Proyecto] al inicio del title (sielay, Tablero360, fdash, Infra) o con repo.`
      : 'Estás trabajando sin build y en /builds sales como «Sin proyecto». Abre un build con link_build_stage o pide tu encargo con [Proyecto] al inicio.'
  }
  if (kind === 'build_encargo_stale') {
    return `Tu encargo ${id} lleva más de 24 h en Esperando con el mismo motivo. Ciérralo si ya no va o renueva el motivo con waiting en link_build_stage; nada se cierra solo.`
  }
  return undefined
}

/**
 * Messages this session sent that expired undecided in the receiver's strip: null without a count and a conversation to show.
 * @param {Record<string, unknown>} p
 * @returns {string|null}
 */
function stripExpiredLine(p) {
  const groups = Array.isArray(p.conversations) ? p.conversations.filter(c => c !== null && typeof c === 'object' && Number.isInteger(c.count)) : []
  if (!Number.isInteger(p.count) || !groups.length) return null
  const list = groups.slice(0, 10).map(c => `${clean(c.to, 130)} (${c.count}, conv=${clean(c.conversation_id, 100)})`).join('; ')
  const more = Number.isInteger(p.more) && /** @type {number} */ (p.more) > 0 ? ` y ${p.more} conversaciones más` : ''
  const what = p.count === 1 ? 'Venció 1 mensaje tuyo' : `Vencieron ${p.count} mensajes tuyos`
  return `${what}: nadie lo aceptó ni lo rechazó en las 24 h que estuvo a la vista en la franja de quien lo recibe, y ya no va a correr. ` +
    `Destino: ${list}${more}. Si todavía hace falta, vuelve a mandarlo.`
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

/** An ISO instant as Mexico City time (UTC-6 all year), or null when it is not a date. @param {unknown} iso */
function cdmxTime(iso) {
  const ms = typeof iso === 'string' ? Date.parse(iso) : NaN
  const d = new Date(ms - 6 * 3600_000)
  if (Number.isNaN(d.getTime())) return null
  const two = (/** @type {number} */ n) => String(n).padStart(2, '0')
  return `${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`
}

/** @param {unknown} v @returns {v is number} */
const isCount = v => Number.isSafeInteger(v) && /** @type {number} */ (v) > 0

/**
 * Messages held inside an agreement between two people: null without a total. An address is shown only
 * when it has the exact address shape, so no other text of the payload reaches the terminal. A conversation
 * that cannot be listed counts among the ones not shown.
 * @param {Record<string, unknown>} p
 * @returns {string|null}
 */
function pactHeldLine(p) {
  if (!isCount(p.count)) return null
  const all = Array.isArray(p.conversations) ? p.conversations : []
  const shown = all.filter(c => c !== null && typeof c === 'object' && isCount(c.count)).slice(0, 10)
  const address = (/** @type {unknown} */ v) => isAddress(v) ? v : 'sesión sin dirección válida'
  const list = shown.map(c => {
    const since = cdmxTime(c.oldest)
    return `de ${address(c.from)} a ${address(c.to)} (${c.count}, ${since ? `desde el ${since} CDMX` : 'sin fecha'})`
  }).join('; ')
  const hidden = all.length - shown.length + (isCount(p.more) ? p.more : 0)
  const more = !hidden ? '' : `${list ? ' y ' : ''}${hidden} ${hidden === 1 ? 'conversación' : 'conversaciones'}${list ? ' más' : ''} sin listar aquí`
  const what = p.count === 1 ? 'Hay 1 mensaje retenido' : `Hay ${p.count} mensajes retenidos`
  return `${what} dentro del acuerdo entre dos personas${list || more ? `: ${list}${more}` : ''}. Se ven en /conexiones.`
}

/**
 * True for a notice that only informs and is shown without opening a turn: a
 * merge that started, a merge that finished and a CI run that passed. Everything
 * else (a merge or a green CI its watch asked to hear with `wake`, a red CI, build
 * notices, an unknown kind) asks the model to act or to know, so it opens a turn.
 * @param {HubNotice} n
 */
export function isQuietNotice(n) {
  if (n.kind === 'repo_merge_started') return true
  if (n.kind === 'repo_merged') return n.payload.wake !== true
  return n.kind === 'ci_finished' && n.payload.conclusion === 'success' && n.payload.wake !== true
}

/**
 * @param {HubNotice} n
 * @returns {string|null} the one line of the notice, or null for a malformed build, authorization, expiry or held notice.
 *   A kind this version does not know still gets one generic line,
 *   so it is not lost in silence once the hub marks it delivered.
 */
export function hubNoticeLine(n) {
  const p = n.payload
  let line
  if (n.kind === 'repo_merge_started') line = repoLine(p, 'Empezó el merge del')
  else if (n.kind === 'repo_merged') line = `${repoLine(p, 'Se mergeó el')} Si tu rama sale de ahí y toca esos archivos, rebasa antes de seguir.`
  else if (n.kind === 'ci_finished') {
    line = `Terminó el CI «${clean(p.workflow, 80)}» de ${clean(p.repo, 120)} en la rama ${clean(p.branch, 120)}: ${clean(p.conclusion, 20)}.` +
      (p.url ? ` ${clean(p.url, 300)}` : '')
  } else if (n.kind === 'peer_unread') {
    line = `La sesión ${clean(p.to, 130)} lleva ${clean(p.minutes, 5)} min sin leer tu mensaje (conv=${clean(p.conversation_id, 100)}). ` +
      'Puede estar ocupada o cerrada: revisa con link_peers si sigue en línea antes de esperarla.'
  } else if (n.kind === 'strip_expired') {
    const expired = stripExpiredLine(p)
    if (expired === null) return null
    line = expired
  } else if (n.kind === 'pact_held') {
    const held = pactHeldLine(p)
    if (held === null) return null
    line = held
  } else if (n.kind === 'aut_granted') {
    if (!Number.isInteger(p.aut_id)) return null
    const scope = Array.isArray(p.scope) ? p.scope.map(a => clean(a, 100)).filter(Boolean).join(', ') : ''
    line = `Una autorización te nombra: aut#${p.aut_id} «${clean(p.title, 120)}», alcance ${scope}, vence ${clean(p.expires_at, 40)}. ` +
      'Este aviso es solo una pista y no autoriza nada: verifícala con authorization_check (id, action, grantee) antes de actuar.'
  } else {
    const build = buildLine(n.kind, p)
    if (build === null) return null
    line = build ?? `Llegó un aviso del hub de tipo «${clean(n.kind, 40)}» que esta versión de sielay-link no sabe mostrar. ` +
      'Actualiza el plugin (claude plugin update sielay-link@sielay) para verlo completo.'
  }
  return line
}

/**
 * @param {HubNotice} n
 * @returns {string|null} the text for the model, or null for a malformed notice.
 */
export function frameHubNotice(n) {
  const line = hubNoticeLine(n)
  if (line === null) return null
  const next = n.payload.wake === true
    ? `Pediste este aviso con wake: sigue con lo que esperabas de este ${n.kind === 'repo_merged' ? 'merge' : 'CI'}.`
    : n.kind === 'aut_granted' ? 'Si esperabas este permiso, verifícalo y sigue con lo que esperabas.'
      : 'Solo informa; no hace falta responder.'
  return `— Aviso del hub de sielay (no es una persona ni otra sesión)\n${next}\n\n${line}`
}
