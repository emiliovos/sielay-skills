// De hallazgos.jsonl (ya comprobado por hallazgos-veredicto-lib.mjs) al `stage_detail` de la etapa Revisar,
// el que el coordinador manda con link_build_stage: lo ven el detalle del build en /builds y el «Más» de su fila
// en Línea. Puro. Los `items` de una etapa reemplazan a los anteriores de la misma etapa, así que `max` deja
// lugar para la otra evidencia de Revisar (el reporte, la corrida): el coordinador la pone después de estos.
//
// Primer item: el conteo por veredicto. Luego un item por hallazgo, Critical y High primero; si no caben todos,
// el último dice cuántos faltan. Un corregido que git no pudo comprobar en esta corrida sale «sin comprobar» y no
// cuenta como corregido; los renglones ilegibles se cuentan aparte.
//
// El texto va entero, sin recortar: el plugin y el hub primero limpian los secretos y luego recortan (label 80,
// value 160). Un corte aquí podría partir un secreto antes de que el limpiador lo reconozca.

export const ETAPA_REVISAR = 6
export const ITEMS_MAX = 8
const ORDEN = ['critical', 'high', 'medium', 'low']

const texto = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')

const rango = (h) => {
  const i = ORDEN.indexOf(texto(h.severidad).toLowerCase())
  return i === -1 ? ORDEN.length : i
}

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`

function conteo(lista, ilegibles) {
  const de = (v) => lista.filter(({ h, sinComprobar }) => h.veredicto === v && !sinComprobar).length
  const partes = [
    plural(de('corregido'), 'corregido', 'corregidos'),
    plural(de('rechazado'), 'rechazado', 'rechazados'),
    `${de('para_despues')} para después`,
  ]
  const sin = lista.filter((x) => x.sinComprobar).length
  if (sin) partes.push(`${sin} sin comprobar`)
  const script = lista.filter(({ h }) => h.marcado_por === 'script').length
  if (script) partes.push(`${script} lo pasó el script`)
  if (ilegibles) partes.push(plural(ilegibles, 'renglón ilegible', 'renglones ilegibles'))
  return { label: 'Hallazgos', value: partes.join(' · ') }
}

function valor({ h, sinComprobar }) {
  const problema = texto(h.problema) || 'sin descripción'
  if (sinComprobar) return `sin comprobar (git no pudo confirmar el commit): ${problema}`
  if (h.veredicto === 'corregido') {
    const commit = texto(h.commit).slice(0, 7)
    return commit ? `corregido en ${commit}: ${problema}` : `corregido: ${problema}`
  }
  if (h.veredicto === 'rechazado') return `rechazado: ${problema} — ${texto(h.motivo)}`
  const razon = h.marcado_por === 'script' ? texto(h.razon) : ''
  return razon ? `para después (${razon}): ${problema}` : `para después: ${problema}`
}

const item = (x) => ({
  label: `${texto(x.h.severidad) || 'sin severidad'} · ${texto(x.h.archivo) || 'sin archivo'}`,
  value: valor(x),
})

/**
 * renglones de leerRenglones → `{ stage: 6, items }`, o null si no hay hallazgos ni renglones ilegibles.
 * `errores` son los de revisarHallazgos: el renglón con hallazgo que aparece ahí no se pudo comprobar.
 * `max` (1 a 8) es cuántos items ocupa, el conteo incluido.
 */
export function detalleRevision(renglones, { max = ITEMS_MAX, errores = [] } = {}) {
  const tope = Math.min(ITEMS_MAX, Math.max(1, Number.isSafeInteger(max) ? max : ITEMS_MAX))
  const fallaron = new Set((errores ?? []).map((e) => e?.n))
  const lista = renglones.filter((r) => r.hallazgo).map((r) => ({ h: r.hallazgo, sinComprobar: fallaron.has(r.n) }))
  const ilegibles = renglones.filter((r) => !r.hallazgo).length
  if (!lista.length && !ilegibles) return null
  const ordenados = lista.map((x, i) => ({ x, i })).sort((a, b) => rango(a.x.h) - rango(b.x.h) || a.i - b.i).map(({ x }) => x)
  const lugares = tope - 1
  const caben = ordenados.length <= lugares ? ordenados.length : Math.max(0, lugares - 1)
  const items = [conteo(lista, ilegibles), ...ordenados.slice(0, caben).map(item)]
  const faltan = ordenados.length - caben
  if (faltan && items.length < tope) items.push({ label: 'Más hallazgos', value: `${faltan} más en hallazgos.jsonl` })
  return { stage: ETAPA_REVISAR, items }
}
