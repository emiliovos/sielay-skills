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
]
const NEWS = [
  'AVANCE: pasé las pruebas a la carpeta nueva',
  'AVANCE: quité el worktree viejo',
  'AVANCE: rebase sobre master sin conflictos',
  'AVANCE: el handoff está en /home/ana/handoffs/clear.md',
  'AVANCE limpiada web-3 (checkpoint 13:55): ya retoma desde su handoff',
  'AVANCE: no hay cambios en el servidor',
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
