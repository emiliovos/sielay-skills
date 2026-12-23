// UserPromptSubmit: solo con el prompt exacto «retoma» o «retoma <sesion>» mete la Retoma saneada y marca el puntero.
import { entorno, principal } from './entorno.mjs';
import { elegir, hace, leerHandoff, leerPunteros, listaPorNombre, marcarUsado, nombreSesion, textoInyectado, vigentes } from './retoma-lib.mjs';

export function pedido(prompt) {
  const m = /^retoma(?:\s+([A-Za-z0-9._-]{1,64}))?[.!]?$/i.exec(String(prompt ?? '').trim());
  return m ? { sesion: m[1] ?? null } : null;
}

export function alPedir(input, deps = {}) {
  const q = pedido(input.prompt);
  if (!q) return '';
  const e = entorno(deps);
  const lista = vigentes(leerPunteros(e), e.ahoraMs);
  let p;
  if (q.sesion) {
    p = lista.filter((x) => nombreSesion(x) === q.sesion).sort((a, b) => b.escrito.localeCompare(a.escrito))[0];
    if (!p) return `No hay una Retoma vigente de «${q.sesion}».`;
  } else {
    const r = elegir(lista, { desdePid: e.desdePid, cwd: input.cwd });
    if (r.otros) return `Esta sesión no tiene Retoma propia; hay de otras sesiones en esta carpeta, di cuál: ${listaPorNombre(r.otros)}.`;
    p = r.uno;
    if (!p) return '';
  }
  if (p.usado) return `La Retoma de ${p.ruta} ya entró hace ${hace(p.usado, e.ahoraMs)}. Si la quieres otra vez, léela con Read.`;
  const h = leerHandoff(p, e);
  if (h.motivo) return `La Retoma no se mete: ${h.motivo}. Revisa el archivo con Read.`;
  if (!marcarUsado(p, e.ahoraMs, e)) return `La Retoma no se mete: no se pudo marcar su puntero en ~/.cache/si/retoma. Revisa el archivo con Read.`;
  return textoInyectado(p, h.bloque, e.ahoraMs);
}

principal(import.meta.url, 'UserPromptSubmit', alPedir);
