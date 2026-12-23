// SessionStart (startup y clear): una línea si hay una Retoma vigente de esta sesión. No inyecta la Retoma.
import { entorno, principal } from './entorno.mjs';
import { elegir, hace, leerHandoff, leerPunteros, listaPorNombre, vigentes } from './retoma-lib.mjs';

export function alArrancar(input, deps = {}) {
  const e = entorno(deps);
  const r = elegir(vigentes(leerPunteros(e), e.ahoraMs), { desdePid: e.desdePid, cwd: input.cwd });
  if (r.otros) return `Hay Retomas de otras sesiones en esta carpeta: ${listaPorNombre(r.otros)}. Ninguna entra sin que la pidas por nombre.`;
  if (!r.uno || r.uno.usado) return '';
  const h = leerHandoff(r.uno, e);
  if (h.motivo) return `Hay una Retoma que no se ofrece: ${h.motivo}.`;
  return `Hay Retoma de hace ${hace(r.uno.escrito, e.ahoraMs)} en ${r.uno.ruta}; di «retoma» para meterla.`;
}

principal(import.meta.url, 'SessionStart', alArrancar);
