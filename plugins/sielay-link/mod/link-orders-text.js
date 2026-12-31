// Whether a progress note tells its reader to do something: it carries a command
// to run, or one of its lines starts with an instruction. Such a note must not
// wait for the next turn as one that only informs. By words, so it catches the
// usual shapes, not every wording; in doubt it wakes. Pure (no `$`).
// Known limits, these still wait: a program outside PROGRAMS (`jq`, `kill`), a slash
// command without backticks that SLASH does not name, an instruction after «a)» or
// «(parte b)», a bare «sigue», a noun as the request («te toca el rebase») and
// «falta que hagas…». And these wake though they only inform: a state told with a
// verb in the present after a comma or «y» («lee el estado y manda el aviso»), a
// program named there («npm y git en la otra máquina») and a one-word web route
// between backticks (`/builds`).

/** `/si:checkpoint`, `/clear`: a slash command, not a path (`/etc/x`). */
const SLASH = /(?<![\p{L}\p{N}/._~-])\/(?:[a-z][a-z-]*:[a-z][a-z-]*|checkpoint|clear|compact|reload-plugins)(?![\p{L}\p{N}/-])/u

/** Programs whose name is no ordinary word: with something after it, it is a command. */
const PROGRAMS = 'sudo|git|gh|npm|npx|pnpm|yarn|bash|sh|ssh|scp|rsync|curl|docker|tmux|systemctl|crontab|chmod|rm|cd'

/** A shell line, at the start of a piece, with or without `VAR=value` in front: a program and its argument, or a script by its path. */
const SHELL = new RegExp(`^(?:[A-Z_][A-Z0-9_]*=\\S*\\s+)*(?:[$!]\\s+\\S|\\.{1,2}/[\\w./-]+|(?:${PROGRAMS})\\s+(?:-|[\\p{L}\\p{N}./~"'$])|(?:node|make|claude|python3?)\\s+(?:-|[\\w./~-]*[./-][\\w./~-]*|deploy|test|build))`, 'u')

/** What sits between backticks, wherever it is in the line. */
const QUOTED = /`([^`\n]{3,400})`/g

/** Any slash command, when it is all there is between backticks; `/etc` and the like are folders. */
const QUOTED_SLASH = /^\/(?!(?:bin|dev|etc|home|lib|mnt|opt|proc|root|run|srv|sys|tmp|usr|var)(?:\s|$))[a-z][a-z-]*(?::[a-z][a-z-]*)?(?:\s.*)?$/

/** Imperatives for «tú» that open a request, without accents. */
const TU = 'corre|ejecuta|revisa|haz|manda|responde|contesta|abre|cierra|empuja|rebasa|encola|mergea|despliega|reinicia|deten|usa|lee|mira|checa|verifica|pon|quita|borra|agrega|avisa|pregunta|retoma|toma|pasa|instala|actualiza|enciende|apaga|activa|confirma|dime|dame|arregla|corrige|limpia|sube|baja|cancela|libera|cambia|crea|escribe|prepara|aplica|lanza|arranca|deja|reporta|envia|rehaz|busca|anota|mueve'
/** The same for «usted»; with -n, for «ustedes». «Rebase», «cierre», «reporte» and «arranque» are nouns more often. */
const USTED = 'corra|ejecute|revise|haga|mande|responda|conteste|abra|empuje|encole|mergee|despliegue|reinicie|detenga|use|lea|mire|cheque|verifique|ponga|quite|borre|agregue|avise|pregunte|retome|tome|pase|instale|actualice|encienda|apague|active|confirme|diga|arregle|corrija|limpie|suba|baje|cancele|libere|cambie|cree|escriba|prepare|aplique|lance|deje|envie|entregue|rehaga|busque|anote|copie|mueva|pruebe'
/** Verbs that are also a noun or tell a state («prueba nueva», «sigue en borrador», «espera su CI»): what follows decides. */
const WITH_NEXT = '(?:sigue|siga|continua|continue) (?:con|por|desde)|(?:espera|espere) (?:a|mi)|esperame|vuelv[ae]n? a|prueba (?:con|el|la|los|las)|(?:copia|entrega|arranque|reporte) (?:el|la|los|las)|reporten'
const PRONOUN = '(?:me|te|se|le|les|nos)?(?:lo|la|los|las)?'
const INSTRUCTION = new RegExp(`^(?:por favor|favor de|puedes|debes|tienes que|hay que|necesito que|(?:te|les) pido que|(?:${TU}|(?:${USTED})n?|${WITH_NEXT}|(?:prueba|copia|entrega)(?=l[oa]))${PRONOUN}|no (?:me |te |se |le |lo |la |les |los |las )?(?:(?:${USTED})n|(?!antes\\b|despues\\b|mas\\b|menos\\b|tres\\b|seis\\b|tienes\\b)[a-z]{2,}(?:as|es)))(?![a-z0-9])`)

/** «Siguiente: correr…», «te toca revisar…»: what is left to do, in the infinitive. «Me falta…» and «tengo pendiente…» are the sender's own. */
const LEFT_TO_DO = /(?<![a-z0-9])(?<!\b(?:me|nos|no|no hace|tengo|tenemos) )(?:siguientes?|pendientes?|falta|te toca)[*_:]{0,6}\s{1,3}(?!(?:ayer|lugar|primer|tercer|cualquier)\b)[a-z]+[aei]r(?:me|te|se|le|les|nos)?(?:lo|la|los|las)?(?![a-z0-9])/

const PAST = /^\p{L}+[éó](?!\p{L})/u

/** List marks, quotes and numbering in front of a line. */
const LEAD = /^(?:(?:(?!\.{1,2}\/)[^\p{L}\p{N}/$!])+|\d+[.)]\s+)+/u

/** What may come before the verb. «Ya retoma desde su handoff» is how a cleanup notice tells its state. */
const OPENER = /^(?:(?:ahora|luego|ya(?! retoma desde su\b)|después|despues|cuando pueda[sn]?|tú)[,\s]+)+/iu

/** @param {string} s @returns {string} */
const plain = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Where an instruction can start inside a line: after «: » (also «:** »), a full stop, a semicolon, a comma, «·» or «y». */
const PIECES = /[:.;,][*_]*\s+|\s(?:·|y)\s+/

/** @param {string} piece @returns {boolean} */
function orders(piece) {
  const text = piece.normalize('NFC').replace(LEAD, '').replace(OPENER, '')
  // «pasé», «quité», «cerró»: what already happened, not an instruction.
  return SHELL.test(text) || (!PAST.test(text) && INSTRUCTION.test(plain(text)))
}

/**
 * @param {unknown} body the message body
 * @param {RegExp} header the header that opened it, anchored at the start of the first line
 * @returns {boolean} whether it tells the reader to run or do something
 */
export function givesOrders(body, header) {
  if (typeof body !== 'string') return false
  if (SLASH.test(body)) return true
  const [first = '', ...rest] = body.split(/\r\n|[\n\r\u2028\u2029]/).map(l => l.trim()).filter(Boolean)
  const lines = [first.replace(header, '').replace(/^\s*#\d+/, ''), ...rest]
  if (lines.some(l => [...l.matchAll(QUOTED)].some(m => SHELL.test(m[1].trim()) || QUOTED_SLASH.test(m[1].trim())))) return true
  // «AVANCE #12 parte b: corre X» puts the instruction after the label.
  return lines.some(l => LEFT_TO_DO.test(plain(l)) || l.split(PIECES).some(orders))
}
