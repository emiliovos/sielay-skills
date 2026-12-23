// UserPromptSubmit: solo con el prompt exacto «retoma» o «retoma <sesion>» mete la Retoma saneada y marca el puntero.
import { entorno, principal } from './entorno.mjs';
import { ancestros, elegir, hace, leerHandoff, leerPunteros, marcarUsado, nombreSesion, textoInyectado, vigentes, vivo } from './retoma-lib.mjs';

export function pedido(prompt) {
  const m = /^retoma(?:\s+([A-Za-z0-9._-]+))?[.!]?$/i.exec(String(prompt ?? '').trim());
  return m ? { sesion: m[1] ?? null } : null;
}

export function alPedir(input, deps = {}) {
  const q = pedido(input.prompt);
  if (!q) return '';
  const e = entorno(deps);
  const lista = vigentes(leerPunteros(e), e.ahoraMs);
  let p;
  if (q.sesion) {
    const con = lista.filter((x) => nombreSesion(x) === q.sesion).sort((a, b) => b.escrito.localeCompare(a.escrito));
    p = con[0];
    if (!p) return `No hay una Retoma vigente de «${q.sesion}».`;
  } else {
    const r = elegir(lista, { ancestros: ancestros(e.desdePid, e), cwd: input.cwd, vivo: (c) => vivo(c, e) });
    if (r.varios) return `Hay ${r.varios.length} Retomas en esta carpeta; di cuál: ${r.varios.map((x) => `«retoma ${nombreSesion(x)}»`).join(', ')}.`;
    p = r.uno;
    if (!p) return '';
  }
  if (p.usado) return `La Retoma de ${p.ruta} ya entró hace ${hace(p.usado, e.ahoraMs)}. Si la quieres otra vez, léela con Read.`;
  const h = leerHandoff(p, e);
  if (h.motivo) return `La Retoma no se mete: ${h.motivo}. Revisa el archivo con Read.`;
  marcarUsado(p, e.ahoraMs, e.io);
  return textoInyectado(p, h.bloque, e.ahoraMs);
}

principal(import.meta.url, 'UserPromptSubmit', alPedir);
