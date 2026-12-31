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
  // after a comma or «y»
  'AVANCE: listo, corre la medida',
  'AVANCE: ya quedó, mándame la salida',
  'AVANCE: listo y ahora revisa #12',
  // with a word in front of the verb
  'AVANCE: cuando puedas, revisa el diff',
  'AVANCE: cuando puedas revisa el diff',
  'AVANCE: ahora corre la medida',
  'AVANCE: luego revisa #12',
  'AVANCE: después corre la medida',
  'AVANCE: ya corre la medida',
  'AVANCE: ya puedes cerrar',
  'AVANCE: Tú corre la medida',
  // what is left to do, in the infinitive
  'AVANCE: Siguiente: correr la medida en la otra máquina',
  'AVANCE: quedó.\n**Siguiente:** correr la medida',
  'AVANCE: Pendiente: revisar el PR 12',
  'AVANCE: falta correr la medida',
  'AVANCE: te toca revisar #12',
  // asked with «que»
  'AVANCE: necesito que corras la medida',
  'AVANCE: te pido que revises #12',
  // more verbs
  'AVANCE: aplica la migración en la copia',
  'AVANCE: lanza el run de nuevo',
  'AVANCE: arranca el vigía',
  'AVANCE: prueba con la rama nueva',
  'AVANCE: pruébalo en la otra máquina',
  'AVANCE: deja la rama como está',
  'AVANCE: vuelve a correr el run',
  'AVANCE: reporta el resultado',
  'AVANCE: reporte el resultado',
  'AVANCE: envía el veredicto',
  'AVANCE: entrega el reporte',
  'AVANCE: rehaz el commit',
  'AVANCE: busca quién lee esa línea',
  'AVANCE: anota la anomalía',
  'AVANCE: copia el handoff',
  'AVANCE: mueve el worktree',
  // for more than one reader
  'AVANCE: corran la medida',
  'AVANCE: mándenme la salida',
  'AVANCE: no muevan la rama',
  // between backticks
  'AVANCE: para verlo\n`SIELAY_X=1 node scripts/ops/x.mjs`',
  'AVANCE: siguiente: `/verify`',
  'AVANCE: listo; luego `/code-review medium`',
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
  'AVANCE: rebase sobre master',
  'AVANCE: prueba nueva',
  'AVANCE: listo, quedó',
  'AVANCE: listo, prueba nueva y rebase sobre master',
  'AVANCE: ya quedó y ahora está en verde',
  'AVANCE: copia de la base lista, entrega completa',
  'AVANCE: las dos ramas pasan y corren en la otra máquina',
  'AVANCE: no pasan dos pruebas',
  'AVANCE: me falta revisar el PR 12',
  'AVANCE: solo tengo pendiente retirar mis worktrees',
  'AVANCE: listo. No hace falta contestar',
  'AVANCE: PR 12 en verde. Reporte del día en la carpeta de siempre',
  'AVANCE: siguiente corte, ayer quedó el primero',
  'AVANCE: quedó en `/tmp` y en `/home/ana/x.md`',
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
