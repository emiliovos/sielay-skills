import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isBoard } from '../../plugins/sielay-link/mod/link-board.js'
import { isQuiet, parseQuietRule } from '../../plugins/sielay-link/mod/link-quiet-hold.js'

const inbox = parseQuietRule('AVANCE', 'turno')
const board = parseQuietRule('AVANCE', 'tablero')

const ORDERS = [
  'AVANCE: corre la medida con la rama nueva',
  'AVANCE #12 parte b: revisa el diff',
  'AVANCE\nMándame la salida del vigía',
  'AVANCE: córrelo en la otra máquina',
  'AVANCE: por favor cierra la conversación',
  'AVANCE: no muevas la rama',
  'AVANCE: quedó la rama.\n- Reinicia el servicio',
  'AVANCE: terminé, sigue /si:checkpoint',
  'AVANCE: para verlo\n`gh pr checks 12 --watch`',
  'AVANCE: el comando es: git fetch origin',
  'AVANCE: sigue con la fase 2',
  'AVANCE: arregla el lint',
  'AVANCE: espera mi aviso',
  'AVANCE: listo, con `gh pr checks 12` se ve',
  'AVANCE: pnpm test',
  'AVANCE: ./scripts/x.sh',
  'AVANCE: ya quedó. Corre la medida',
  'AVANCE #12 · parte b · corre la medida',
  'AVANCE: quedó.\n**Siguiente:** corre la medida',
]
const NEWS = [
  'AVANCE: pasé las pruebas a la carpeta nueva',
  'AVANCE: quité el worktree viejo',
  'AVANCE: rebase sobre master sin conflictos',
  'AVANCE: el handoff está en /home/ana/handoffs/clear.md',
  'AVANCE limpiada web-3 (checkpoint 13:55): ya retoma desde su handoff',
  'AVANCE: no hay cambios en el servidor',
  'AVANCE: PR 12 en verde. Sigue en borrador',
  'AVANCE: rebasado. Espera su CI',
  'AVANCE: listo · prueba nueva en la carpeta de siempre',
  'AVANCE: node 22 instalado en la otra máquina',
  'AVANCE: quedó en `scripts/ops/x.mjs` y en `server/lib`',
  'AVANCE: no antes de las 18:00 por la ventana del proveedor',
]

test('an AVANCE that carries a command or starts with an instruction does not wait', () => {
  for (const body of ORDERS) {
    assert.equal(isQuiet(body, inbox), false, body)
    assert.equal(isBoard({ body }, board), false, body)
  }
})

test('an AVANCE that only tells what happened still waits', () => {
  for (const body of NEWS) {
    assert.equal(isQuiet(body, inbox), true, body)
    assert.equal(isBoard({ body }, board), true, body)
  }
})

test('without the inbox mode nothing changes: the wait is minutes', () => {
  assert.equal(isQuiet(ORDERS[0], parseQuietRule('AVANCE')), true)
})
