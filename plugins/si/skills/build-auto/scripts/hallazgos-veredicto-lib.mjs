// Reglas del veredicto de cada hallazgo del revisor (plans/<plan>/hallazgos.jsonl).
// Solo avisa: pasa a «para_despues» lo que no se sostiene y deja escrito por qué; no frena nada.
//
// Un renglón: { vuelta, severidad, archivo, problema, propuesta, veredicto, motivo, commit, punta_revisada }.
// veredicto: corregido | rechazado | para_despues.
// - Sin veredicto (o uno desconocido): para_despues.
// - rechazado sin motivo: para_despues.
// - corregido: su `commit` tiene que ser posterior a la revisión que encontró el hallazgo, o sea, estar en
//   punta_revisada..HEAD. Si no lo está (o falta, o git no lo conoce): para_despues.
// Un corregido que pasa queda con `comprobado: { head, commit }`. Una corrida posterior lo vuelve a comprobar
// mientras git tenga sus sha; tras un rebase (sha que ya no existen) no lo degrada y lo dice aparte.
// Al cambiar un veredicto se guardan `veredicto_original`, `marcado_por: 'script'` y `razon`.
// Un renglón ya marcado se vuelve a juzgar en cada corrida por lo que afirmaba: si ya se sostiene, recupera
// su veredicto. Si la punta revisada ya no está en la rama, o git falla, no se juzga: «no se pudo comprobar».

export const VEREDICTOS = ['corregido', 'rechazado', 'para_despues']
const SHA_COMPLETO = /^[0-9a-f]{40}$/

const texto = (v) => (typeof v === 'string' ? v.trim() : '')

/**
 * Lee el contenido de hallazgos.jsonl. Devuelve un renglón por línea no vacía:
 * `{ n, hallazgo }` si se pudo leer o `{ n, crudo, error }` si está roto (se conserva tal cual).
 */
export function leerRenglones(contenido) {
  const out = []
  contenido.split('\n').forEach((linea, i) => {
    if (!linea.trim()) return
    try {
      const hallazgo = JSON.parse(linea)
      if (!hallazgo || typeof hallazgo !== 'object' || Array.isArray(hallazgo)) throw new Error('no es un objeto')
      out.push({ n: i + 1, hallazgo })
    } catch (e) {
      out.push({ n: i + 1, crudo: linea, error: `renglón roto: ${e.message}` })
    }
  })
  return out
}

export function escribirRenglones(renglones) {
  return renglones.map((r) => (r.hallazgo ? JSON.stringify(r.hallazgo) : r.crudo)).join('\n') + '\n'
}

const MARCAS = ['veredicto_original', 'marcado_por', 'razon']

function degradar({ comprobado: _sello, ...h }, razon) {
  return { ...h, veredicto_original: h.veredicto ?? null, veredicto: 'para_despues', marcado_por: 'script', razon }
}

/**
 * Lo que el renglón afirma, sin las marcas del script. Un renglón que el script ya marcó se vuelve a juzgar
 * por su veredicto original (o por el que le haya puesto una persona después), con los datos de hoy:
 * si ya se sostiene, recupera su veredicto; si no, sigue marcado.
 */
function loQueAfirma(h) {
  if (h.marcado_por !== 'script') return h
  const limpio = Object.fromEntries(Object.entries(h).filter(([k]) => !MARCAS.includes(k)))
  limpio.veredicto = h.veredicto === 'para_despues' ? h.veredicto_original : h.veredicto
  return limpio
}

class NoSePudo extends Error {}

/**
 * Por qué un corregido no se sostiene, o null si su commit está en punta_revisada..HEAD.
 * `git` = { existe(sha) -> bool, esAncestro(a, b) -> bool }; lanza si git mismo falla.
 * Lanza NoSePudo si la punta revisada ya no está en la rama (rebase): eso no se puede juzgar.
 */
function razonCorregido(h, git) {
  const commit = texto(h.commit)
  const punta = texto(h.punta_revisada)
  if (!commit) return 'corregido sin commit'
  if (!SHA_COMPLETO.test(commit)) return `el commit «${commit}» no es un sha completo`
  if (!SHA_COMPLETO.test(punta)) return 'corregido sin punta_revisada (sha completo de la punta que se revisó)'
  if (!git.existe(punta)) throw new NoSePudo(`punta_revisada ${punta.slice(0, 12)} no existe en este repo (¿rebase, gc o --repo de otro clon?)`)
  if (!git.existe(commit)) return `el commit ${commit} no existe en este repo`
  if (!git.esAncestro(punta, 'HEAD')) throw new NoSePudo(`punta_revisada ${punta.slice(0, 12)} ya no está en la rama (¿rebase o --repo de otro carril?)`)
  if (!git.esAncestro(commit, 'HEAD')) return `el commit ${commit} no está en la rama (HEAD)`
  if (git.esAncestro(commit, punta)) return `el commit ${commit} es anterior o igual a la revisión que encontró el hallazgo (${punta.slice(0, 12)})`
  return null
}

/**
 * Revisa los renglones. `git` = { head() -> sha, existe(sha), esAncestro(a, b) }; cualquiera puede lanzar.
 * Devuelve { renglones, cambiados, marcados, siguenMarcados, recuperados, comprobados, soloSello, errores },
 * donde las listas llevan { n, razon } o { n, error }. Un error propio (renglón roto, git que falla)
 * nunca cambia el renglón: va a `errores`.
 */
export function revisarHallazgos(renglones, git) {
  const res = { cambiados: 0, marcados: [], siguenMarcados: [], recuperados: [], comprobados: 0, soloSello: [], errores: [] }
  let head = null
  let errorHead = null
  const headActual = () => {
    if (head || errorHead) return head
    try { head = git.head() || null; if (!head) errorHead = 'HEAD vacío' } catch (e) { errorHead = e.message }
    return head
  }

  res.renglones = renglones.map((r) => {
    if (r.error) { res.errores.push({ n: r.n, error: r.error }); return r }
    const original = r.hallazgo
    const yaMarcado = original.marcado_por === 'script'
    const h = loQueAfirma(original)
    const veredicto = texto(h.veredicto)
    let razon = null
    let nuevo = h
    if (!VEREDICTOS.includes(veredicto)) razon = veredicto ? `veredicto desconocido: ${veredicto}` : 'sin veredicto'
    else if (veredicto === 'rechazado' && !texto(h.motivo)) razon = 'rechazado sin motivo'
    else if (veredicto === 'corregido') {
      if (!headActual()) { res.errores.push({ n: r.n, error: `git no responde: ${errorHead}` }); return r }
      // El sello vive en el mismo archivo y cualquiera puede escribirlo: se vuelve a comprobar mientras git
      // tenga los dos sha. Solo tras un rebase (sha que ya no existen) vale el sello, y se dice aparte.
      const sellado = Boolean(h.comprobado && texto(h.comprobado.commit) && h.comprobado.commit === texto(h.commit))
      try {
        // Tras un rebase la punta revisada desaparece o deja de estar en la rama (el objeto viejo puede seguir
        // en el repo hasta un gc). Con la punta aún en la rama, el sello no basta: un commit inventado se degrada.
        const punta = texto(h.punta_revisada)
        if (sellado && (!SHA_COMPLETO.test(punta) || !git.existe(punta) || !git.esAncestro(punta, 'HEAD'))) {
          res.soloSello.push({ n: r.n, razon: `comprobado contra ${String(h.comprobado.head).slice(0, 12)}; sus sha ya no están (rebase)` })
          return r
        }
        razon = razonCorregido(h, git)
      } catch (e) {
        res.errores.push({ n: r.n, error: e instanceof NoSePudo ? e.message : `git falló: ${e.message}` })
        return r
      }
      if (!razon) {
        res.comprobados++
        if (!sellado) nuevo = { ...h, comprobado: { head, commit: texto(h.commit) } }
      }
    }
    if (razon) {
      nuevo = degradar(h, razon)
      ;(yaMarcado ? res.siguenMarcados : res.marcados).push({ n: r.n, razon })
    } else if (yaMarcado) res.recuperados.push({ n: r.n, razon: `vuelve a ${veredicto}` })
    if (JSON.stringify(nuevo) === JSON.stringify(original)) return r
    res.cambiados++
    return { ...r, hallazgo: nuevo }
  })
  return res
}
