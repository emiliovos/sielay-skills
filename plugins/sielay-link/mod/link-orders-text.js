// Whether a progress note tells its reader to do something: it carries a command
// to run, or one of its lines starts with an instruction. Such a note must not
// wait for the next turn as one that only informs. By words, so it catches the
// usual shapes, not every wording; in doubt it wakes. Pure (no `$`).

/** `/si:checkpoint`, `/clear`: a slash command, not a path (`/home/x`). */
const SLASH = /(?<![\p{L}\p{N}/._~-])\/(?:[a-z][a-z-]*:[a-z][a-z-]*|checkpoint|clear|compact|reload-plugins)(?![\p{L}\p{N}/-])/u

/** A shell line: a program of these with something after it, at the start of a line or of what follows «: ». */
const SHELL = /^(?:[$!]\s+\S|(?:sudo|git|gh|npm|npx|node|bash|sh|ssh|scp|curl|docker|tmux|systemctl|crontab|claude|cd|python3?)\s+(?:-|[\p{L}\p{N}./~"'$]))/u

/** Imperatives (tú and usted) that open a request, but «rebase» and «cierre», which are nouns more often, without accents, with or without a pronoun («correlo», «mandame»). */
const VERBS = 'corre|corra|ejecuta|ejecute|revisa|revise|haz|haga|manda|mande|responde|responda|contesta|conteste|abre|abra|cierra|empuja|empuje|rebasa|encola|encole|mergea|mergee|despliega|despliegue|reinicia|reinicie|deten|detenga|usa|use|lee|lea|mira|mire|checa|cheque|verifica|verifique|pon|ponga|quita|quite|borra|borre|agrega|agregue|avisa|avise|pregunta|pregunte|retoma|retome|toma|tome|pasa|pase|instala|instale|actualiza|actualice|enciende|encienda|apaga|apague|activa|active|confirma|confirme|dime|diga|dame|espera a|esperame'
const INSTRUCTION = new RegExp(`^(?:por favor|favor de|ya puedes|puedes|debes|tienes que|hay que|(?:${VERBS})(?:me|te|se|le|les|nos)?(?:lo|la|los|las)?|no (?:me |te |se |le |lo |la |les |los |las )?(?!antes\\b|despues\\b|mas\\b|menos\\b|tres\\b|seis\\b|tienes\\b)[a-z]{2,}(?:as|es))(?![a-z0-9])`)

const PAST = /^\p{L}+[éó](?!\p{L})/u

/** List marks, quotes and numbering in front of a line. */
const LEAD = /^(?:[^\p{L}\p{N}/$!]+|\d+[.)]\s+)+/u

/** @param {string} s @returns {string} */
const plain = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** @param {string} piece @returns {boolean} */
function orders(piece) {
  const text = piece.replace(LEAD, '')
  // «pasé», «quité», «cerró»: what already happened, not an instruction.
  return SHELL.test(text) || (!PAST.test(text.normalize('NFC')) && INSTRUCTION.test(plain(text)))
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
  // «AVANCE #12 parte b: corre X» puts the instruction after the label.
  return lines.some(l => orders(l) || l.split(/:\s+/).slice(1).some(orders))
}
