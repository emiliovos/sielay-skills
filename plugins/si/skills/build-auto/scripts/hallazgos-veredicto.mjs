#!/usr/bin/env node
// Comprueba el veredicto de cada hallazgo del revisor y pasa a «para_despues» lo que no se sostiene.
// Las reglas están en hallazgos-veredicto-lib.mjs. Solo avisa: sale siempre con 0 y no frena nada.
// Se corre al cerrar cada vuelta de revisión, ANTES de rebasar (un rebase cambia los sha).
//
// Uso: node hallazgos-veredicto.mjs <plans/<plan>/hallazgos.jsonl> [--repo <dir>] [--json | --stage-detail [--max N]]
// Con --stage-detail, tras comprobar imprime `{"stage_detail": {...}}` de la etapa Revisar para link_build_stage
// (hallazgos-detalle-lib.mjs); --max (1 a 8, 8 por omisión) deja lugar para la otra evidencia de esa etapa.
// Sin --repo, git corre en la carpeta actual. Reescribe el archivo solo si cambió algún renglón.
import { readFileSync, writeFileSync, renameSync, rmSync, realpathSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { leerRenglones, escribirRenglones, revisarHallazgos } from './hallazgos-veredicto-lib.mjs'
import { detalleRevision } from './hallazgos-detalle-lib.mjs'

function parseArgs(argv) {
  const out = { archivo: null, repo: process.cwd(), json: false, stageDetail: false, max: undefined, sobran: [] }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo') out.repo = argv[++i]
    else if (argv[i] === '--json') out.json = true
    else if (argv[i] === '--stage-detail') out.stageDetail = true
    else if (argv[i] === '--max') out.max = Number(argv[++i])
    else if (!out.archivo) out.archivo = argv[i]
    else out.sobran.push(argv[i])
  }
  return out
}

/** git real en `repo`. existe/esAncestro devuelven bool; cualquier otra salida de git lanza. */
export function gitEn(repo) {
  // LC_ALL=C: el texto de un objeto inexistente se reconoce en inglés.
  const correr = (args) => spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } })
  return {
    head() {
      const r = correr(['rev-parse', 'HEAD'])
      if (r.error || r.status !== 0) throw new Error((r.stderr || r.error?.message || 'rev-parse HEAD falló').trim())
      return r.stdout.trim()
    },
    existe(sha) {
      const r = correr(['cat-file', '-e', `${sha}^{commit}`])
      if (r.error) throw r.error
      if (r.status === 0) return true
      // Solo «no es un objeto válido» quiere decir que no existe; cualquier otra salida es git que falla.
      if (r.status === 128 && /Not a valid object name/.test(r.stderr)) return false
      throw new Error((r.stderr || `cat-file salió con ${r.status ?? r.signal}`).trim())
    },
    esAncestro(a, b) {
      const r = correr(['merge-base', '--is-ancestor', a, b])
      if (r.error) throw r.error
      if (r.status === 0) return true
      if (r.status === 1) return false
      throw new Error((r.stderr || `merge-base salió con ${r.status ?? r.signal}`).trim())
    },
  }
}

const lista = (titulo, items, campo) => (items.length ? [titulo, ...items.map((x) => `  renglón ${x.n}: ${x[campo]}`)] : [])

function imprimir(res, archivo, total, escrito) {
  const lineas = [
    ...lista(`NO SE PUDO COMPROBAR ${res.errores.length} renglón(es) de ${archivo}; quedaron como estaban:`, res.errores, 'error'),
    ...lista(`Pasaron a para_despues ${res.marcados.length} hallazgo(s)${escrito ? '' : ' (sin escribir: falló la escritura)'}:`, res.marcados, 'razon'),
    ...lista(`Siguen en para_despues, marcados por el script, ${res.siguenMarcados.length} hallazgo(s):`, res.siguenMarcados, 'razon'),
    ...lista(`Recuperaron su veredicto ${res.recuperados.length} hallazgo(s):`, res.recuperados, 'razon'),
    ...lista(`Valen solo por su sello de una corrida anterior ${res.soloSello.length} corregido(s); no se pudieron recomprobar:`, res.soloSello, 'razon'),
  ]
  if (!total) lineas.push(`${archivo} no tiene hallazgos.`)
  else if (!res.errores.length && !res.marcados.length && !res.siguenMarcados.length) {
    const sello = res.soloSello.length ? ` (${res.soloSello.length} solo por su sello)` : ''
    lineas.push(`Los ${total} hallazgos de ${archivo} se sostienen${sello}.`)
  }
  lineas.push(`Corregidos comprobados con git en esta corrida: ${res.comprobados}.`)
  console.log(lineas.join('\n'))
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.archivo || args.sobran.length) {
    console.log(`NO SE PUDO COMPROBAR: ${args.archivo ? `sobran argumentos (${args.sobran.join(' ')}); va un archivo por corrida` : 'falta la ruta de hallazgos.jsonl'}. Uso: node hallazgos-veredicto.mjs <hallazgos.jsonl> [--repo <dir>] [--json | --stage-detail [--max N]]`)
    return
  }
  let contenido
  try {
    contenido = readFileSync(args.archivo, 'utf8')
  } catch (e) {
    console.log(`NO SE PUDO COMPROBAR: no se pudo leer ${args.archivo}: ${e.message}`)
    return
  }
  const renglones = leerRenglones(contenido)
  const res = revisarHallazgos(renglones, gitEn(args.repo))
  let escrito = true
  if (res.cambiados) {
    let tmp = null
    try {
      const destino = realpathSync(args.archivo) // si es un enlace, se escribe donde apunta
      tmp = `${destino}.tmp-${process.pid}`
      writeFileSync(tmp, escribirRenglones(res.renglones))
      renameSync(tmp, destino)
    } catch (e) {
      escrito = false
      if (tmp) rmSync(tmp, { force: true })
      res.errores.push({ n: 0, error: `no se pudo escribir ${args.archivo}: ${e.message}` })
    }
  }
  const { marcados, siguenMarcados, recuperados, comprobados, soloSello, errores, cambiados } = res
  const resumen = { marcados, siguenMarcados, recuperados, comprobados, soloSello, errores, cambiados }
  if (args.stageDetail) console.log(JSON.stringify({ stage_detail: detalleRevision(res.renglones, { max: args.max, errores }), ...(errores.length ? { errores } : {}) }))
  else if (args.json) console.log(JSON.stringify({ ...resumen, total: renglones.length, escrito }))
  else imprimir(res, args.archivo, renglones.length, escrito)
}

/** true si este archivo es el que se mandó correr, aunque se llame por un enlace simbólico. */
function esPrincipal() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
  } catch {
    return false
  }
}

if (esPrincipal()) {
  try { main() } catch (e) { console.log(`NO SE PUDO COMPROBAR: error inesperado: ${e.message}`) }
  process.exitCode = 0
}
