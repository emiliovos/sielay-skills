#!/usr/bin/env node
// Pasada mensual de memorias: clasifica cada memoria de una carpeta y propone qué hacer con ella. Solo lee: la lista de
// cambios es una propuesta y aplicarla es de quien la aprueba. `origen`, `revisar` y `type` se aceptan en la raíz del
// frontmatter o bajo `metadata:`; si un campo sale en los dos sitios vale el último.
// Uso: node memorias.mjs propuesta --dir <carpeta> --persona <nombre>... [--hoy AAAA-MM-DD] [--zona <zona>]
//   imprime JSON {hoy, total, conteos:{revisar-vencida,pedir-si,corregir,rellenar}, propuestas:[{archivo, accion, motivo, detalle?}]}
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'

export const ACCIONES = Object.freeze(['revisar-vencida', 'pedir-si', 'corregir', 'rellenar'])
// `origen` vale `deducido`, `sesion:<nombre>` o el nombre de una persona que aprueba; cuáles personas valen lo fija el
// repo con `--persona` (repetible, obligatoria).
const SESION = /^sesion:\S+$/
const origenValido = (o, personas) => o === 'deducido' || SESION.test(o) || personas.includes(o)
// `detalle` cita texto de la memoria: sin caracteres de control (tabulador y salto incluidos) y recortado.
const MAX_DETALLE = 80
export const sanear = (s) => {
  const t = String(s).replace(/[\p{Cc}\p{Cf}]/gu, ' ')
  return t.length > MAX_DETALLE ? `${t.slice(0, MAX_DETALLE - 1)}…` : t
}
const FECHA = /^\d{4}-\d{2}-\d{2}$/

// Un valor entre comillas se toma entero (un `#` adentro no es comentario) y tras ellas solo cabe un comentario; si
// sobra texto se deja crudo para que salga inválido. Sin comillas, el `#` tras un espacio corta.
const sinComillas = (v) => {
  const q = /^\s*(["'])(.*?)\1\s*(#.*)?$/.exec(v)
  return (q ? q[2] : v.replace(/\s+#.*$/, '')).trim()
}

/** Valores de `origen`, `revisar` y `type` del frontmatter (raíz o bajo `metadata:`); null si el campo no está o va vacío. */
export function leerCampos(texto) {
  const lineas = texto.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.replace(/\s+$/, ''))
  const campos = { origen: null, revisar: null, type: null }
  if (lineas[0] !== '---') return campos
  let enMetadata = false
  for (const linea of lineas.slice(1)) {
    if (linea === '---') break
    if (/^metadata:\s*(#.*)?$/.test(linea)) { enMetadata = true; continue }
    if (/^\s*#/.test(linea)) continue
    const m = /^(\s*)(origen|revisar|type):\s*(.*)$/.exec(linea)
    if (m && (m[1] === '' || enMetadata)) campos[m[2]] = sinComillas(m[3]) || null
    else if (/^\S/.test(linea)) enMetadata = false
  }
  return campos
}

// Fecha de calendario real: rechaza el formato torcido y los días que no existen (2026-02-30, 2026-13-01).
const fechaReal = (s) => {
  if (!FECHA.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** Fecha AAAA-MM-DD de calendario en `zona` (lanza RangeError si la zona no existe). */
export const hoyEn = (zona, ms = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: zona }).format(new Date(ms))

// Devuelve {error} si no es un archivo regular o no se puede leer. Un enlace simbólico (roto o no) nunca se sigue: podría
// apuntar fuera de la carpeta. Un archivo raro no debe tumbar ni colgar la pasada. Se abre con O_NOFOLLOW y se vuelve a
// comprobar sobre el descriptor: si el archivo se cambia por un enlace o un FIFO entre lstat y la lectura, no se sigue ni
// se cuelga (O_NONBLOCK no cambia la lectura de un archivo regular).
const ABRIR = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0)
function leerMemoria(ruta) {
  try {
    const st = fs.lstatSync(ruta)
    if (st.isSymbolicLink()) return { error: 'enlace' }
    if (!st.isFile()) return { error: 'no-es-archivo' }
    const fd = fs.openSync(ruta, ABRIR)
    try {
      if (!fs.fstatSync(fd).isFile()) return { error: 'no-es-archivo' }
      return { texto: fs.readFileSync(fd, 'utf8') }
    } finally { fs.closeSync(fd) }
  } catch (e) { return { error: e.code === 'ELOOP' ? 'enlace' : e.code || 'error' } }
}

// Un nombre con comilla invertida o caracteres de control o invisibles rompe la cita entre comillas invertidas.
const NOMBRE_RARO = /[`\p{Cc}\p{Cf}]/u

/** Propuestas para las memorias de `dir` (sin MEMORY.md), en orden de archivo. Una memoria puede salir en más de una acción. */
export function proponer({ dir, hoy, personas = [] }) {
  if (!personas.length) throw new Error('falta --persona: nombra a quien aprueba (una o más)')
  if (!fechaReal(hoy)) throw new Error(`--hoy debe ser AAAA-MM-DD válida: ${hoy}`)
  const archivos = fs.readdirSync(dir).filter((n) => n.endsWith('.md') && n !== 'MEMORY.md').sort()
  const propuestas = []
  for (const archivo of archivos) {
    const add = (accion, motivo, detalle) => propuestas.push({ archivo, accion, motivo, ...(detalle !== undefined && { detalle: sanear(detalle) }) })
    if (NOMBRE_RARO.test(archivo)) { add('corregir', 'nombre de archivo con comilla invertida o caracteres de control', `nombre=${archivo}`); continue }
    const { texto, error } = leerMemoria(path.join(dir, archivo))
    if (texto == null) { add('corregir', 'no se pudo leer como archivo regular', `ilegible=${error}`); continue }
    const { origen, revisar, type } = leerCampos(texto)
    const faltan = []
    if (origen == null) faltan.push('origen')
    else if (!origenValido(origen, personas)) add('corregir', 'origen fuera de formato (persona responsable, deducido o sesion:<nombre>)', `origen=${origen}`)
    if (origen != null && SESION.test(origen) && type === 'feedback') add('pedir-si', 'feedback nacido de otra sesión: no es regla hasta el sí de quien responde', origen)
    if (revisar == null) faltan.push('revisar')
    else if (!fechaReal(revisar)) add('corregir', 'revisar no es una fecha AAAA-MM-DD real', `revisar=${revisar}`)
    else if (revisar < hoy) add('revisar-vencida', 'la fecha de revisar ya pasó', revisar)
    if (faltan.length) add('rellenar', `falta ${faltan.join(' y ')}`)
  }
  const conteos = Object.fromEntries(ACCIONES.map((a) => [a, propuestas.filter((p) => p.accion === a).length]))
  return { hoy, total: archivos.length, conteos, propuestas }
}

// Con realpath en ambos lados: la skill se puede invocar por un enlace (p. ej. un plugin instalado) y aun así es la CLI.
const esCli = () => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)) } catch { return false } }
if (esCli()) {
  const uso = 'Uso: memorias.mjs propuesta --dir <carpeta> --persona <nombre>... [--hoy AAAA-MM-DD] [--zona <zona>]'
  let v, positionals
  try {
    ({ values: v, positionals } = parseArgs({ allowPositionals: true, options: { dir: { type: 'string' }, hoy: { type: 'string' }, zona: { type: 'string' }, persona: { type: 'string', multiple: true } } }))
  } catch (e) { console.error(`memorias: ${e.message}\n${uso}`); process.exit(2) }
  if (positionals[0] !== 'propuesta' || !v.dir || !v.persona?.length) { console.error(uso); process.exit(2) }
  try {
    const delDia = hoyEn(v.zona ?? Intl.DateTimeFormat().resolvedOptions().timeZone)
    console.log(JSON.stringify(proponer({ dir: v.dir, hoy: v.hoy ?? delDia, personas: v.persona })))
  } catch (e) {
    console.error(`memorias: ${e.message}`)
    process.exit(1)
  }
}
