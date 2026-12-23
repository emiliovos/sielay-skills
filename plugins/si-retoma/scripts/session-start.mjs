// SessionStart (startup y clear): una línea si hay una Retoma vigente de esta sesión. No inyecta la Retoma.
import { entorno, principal } from './entorno.mjs';
import { ancestros, elegir, hace, leerHandoff, leerPunteros, nombreSesion, vigentes, vivo } from './retoma-lib.mjs';

export function alArrancar(input, deps = {}) {
  const e = entorno(deps);
  const lista = vigentes(leerPunteros(e), e.ahoraMs).filter((p) => !p.usado);
  if (!lista.length) return '';
  const r = elegir(lista, {
    ancestros: ancestros(e.desdePid, e),
    cwd: input.cwd,
    vivo: (c) => vivo(c, e),
  });
  if (r.varios) return `Hay ${r.varios.length} Retomas en esta carpeta: ${r.varios.map((p) => `«retoma ${nombreSesion(p)}»`).join(', ')}. No se mete ninguna sin que la pidas.`;
  if (!r.uno) return '';
  const h = leerHandoff(r.uno, e);
  if (h.motivo) return `Hay una Retoma que no se ofrece: ${h.motivo}.`;
  return `Hay Retoma de hace ${hace(r.uno.escrito, e.ahoraMs)} en ${r.uno.ruta}; di «retoma» para meterla.`;
}

principal(import.meta.url, 'SessionStart', alArrancar);
