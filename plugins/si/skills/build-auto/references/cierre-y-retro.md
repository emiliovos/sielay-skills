# Cierre y retro (etapa 8)

El coordinador cierra el build con cifras, no con impresiones. Todo sale de lo anotado durante la corrida (`plan.md`, reportes, el visor).

## `retro.yaml`
Se escribe en la carpeta del plan:

```yaml
kind: ui | backend | infra | docs | mixed
entregado: []   # hasta 5: qué quedó en la rama principal o en producción, con el número del PR (y SHA si aplica)
pendientes: []  # hasta 5: qué falta y quién decide ("Deploy: lo decide <persona>")
bien: []        # hasta 5, una línea cada una
mal: []
batallo: []     # donde se perdió tiempo o hubo que rehacer
defectos_solo_revision: 0   # defectos que halló solo la revisión adversaria: ni las pruebas ni la CI los atraparon
propuestas:     # hasta 4
  - text: ""
    applies_to: build-auto | repo | plan
marcador:
  toques_de_la_persona: 0     # aprobaciones, respuestas, correcciones
  tokens: 0                   # por carril y total, si el plugin los da
  reloj_idea_a_merge: ""      # de la primera línea del Frame al merge
  estimado_vs_real: ""        # programado contra real, con la razón real/estimado
  fallas_que_la_revision_no_vio: []   # lo que apareció después de la revisión (CI, e2e, producción); cada elemento: {que: "", modo: <modo>}
  fallas_por_modo: {}         # {<modo>: n} con las fallas del build, del juego cerrado de abajo; los modos sin fallas no se escriben
  cableado:                   # de las tablas «punto de registro → grep» de plan.md (contrato-y-estimado.md)
    puntos: 0                 # filas de todas las fases, sin contar «sin cableado nuevo»
    fallaron_al_cerrar: 0     # filas que dieron `falla` la primera vez que se corrió la tabla de su fase
    sin_tabla: 0              # fases que cerraron sin tabla; debe ser 0
  propuestas_previas:         # de la tabla «Retros previas» del Frame
    leidas: 0                 # filas de la tabla (propuestas y problemas leídos)
    aplicadas: 0              # filas con «sí» que de verdad se aplicaron
    no_aplicadas: 0           # filas con «no», más los «sí» que al final no se aplicaron
  fuera_de_alcance:           # de `fuera-de-alcance.md` (ejecucion-autonoma.md, «Fuera de alcance»)
    hallazgos: 0              # líneas del registro
    piden_issue: 0            # las que tienen «issue» como siguiente paso
  paralelismo:                # para medir si correr carriles en paralelo paga (revision-semanal.md, «Paralelismo»)
    carriles: 1               # carriles que escribieron código, terminales incluidas; chico y fix cuentan 1
    concurrencia_max: 1       # cuántos de esos carriles corrieron a la vez, como máximo
    vueltas_revision: 0       # pasadas del revisor: la primera más cada re-revisión del delta
    conflictos_merge: 0       # rebases o merges con conflicto, entre carriles o contra la rama principal
revisor:                      # revisión adversaria de la etapa 6, sumando todas sus vueltas
  aceptados: 0                # hallazgos Critical/High/Medium que se corrigieron o se dieron por buenos
  rechazados: 0               # hallazgos descartados con evidencia: falsos positivos
  effort: medium              # medium | high | mixto, el esfuerzo con que corrió el revisor; mixto si cambió entre vueltas o entre carriles (la revisión semanal no lo cuenta en su tabla por effort)
calibracion:                  # medio y grande; null en chico o si el repo no tiene juego
  juego: ""                   # ruta del doc del repo
  orden: []                   # los casos en el orden barajado en que los juzgó, p. ej. ["5", "1", "3"]
  concordancia: "x/3"         # de la primera pasada (la que cuenta)
  concordancia_repeticion: "" # de la segunda pasada, si la hubo; "x/n" con n los casos no vistos que juzgó
  repitio: false              # true si hubo la segunda pasada
  falsos_positivos: 0         # de la primera pasada
  defectos_que_dejo_pasar: 0  # de la primera pasada
revision_ciega:               # solo con --revision-ciega; null sin la bandera
  solo_cumplimiento: 0        # hallazgos que solo vio la revisión de cumplimiento
  solo_calidad: 0
  solo_pruebas_ciegas: 0      # defectos que solo atraparon las pruebas a ciegas
  pruebas_mal_hechas: 0
fases:          # una por etapa o carril que corrió, en orden
  - fase: ""                  # "1 Frame", "4 carril backend", "6 revisión de integración"…
    modelo: ""                # el que corrió de verdad, según medir-contexto.mjs
    contexto_max: 0           # tokens, el máximo de esa fase
    subagentes: []            # [{tipo, modelo, contexto_max}] de los que corrieron en la fase
    cortes: 0                 # checkpoints por llegar al corte (líneas «limpio» del build en ~/.cache/si-build-auto/corte/bitacora.log, más los cortes sin tmux que avisaron «listo para clear»; un «limpiar-fallo» va en `mal`)
```

- **`fases` sale medido, no de memoria.** Con las horas de inicio y fin de cada tramo anotadas en `plan.md`, corre `node <carpeta de la skill>/scripts/medir-contexto.mjs --desde <inicio> --hasta <fin>` por fase (la carpeta es la que muestra la skill al cargarse, como dice `presupuesto-de-contexto.md`; en cada sesión que coordinó, con `--sesion <id>` si hubo cortes; una terminal de carril reporta sus propias cifras al cerrar). Si un subagente corrió en otro modelo que el de la tabla «Modelo fijo por rol», o una fase pasó de 150 K sin cortar, va también en `mal` con su porqué.

- **Redacción de cada lista:** un hecho por ítem, una línea (~100 caracteres, máximo 160), que empiece por lo que pasó o lo que se hizo, con PR o SHA cuando aplique. Sin adjetivos ni jerga ("robusto", "sinergia", "end-to-end"). Lo que no aplica va vacío; no se rellena.
- Una propuesta es una regla concreta y accionable ("fijar el tope de tokens por carril desde el Frame"), no una queja.
- **`defectos_solo_revision` se cuenta de los hallazgos de la revisión adversaria**: los que se corrigieron y que ninguna prueba ni corrida de CI había marcado en rojo. Un hallazgo descartado o que ya había atrapado una prueba no cuenta. Sin revisión adversaria, `0` y una línea en `mal` que lo diga.
- **`revisor` se cuenta de los hallazgos de la etapa 6**, de `hallazgos.jsonl` (ya comprobado con `hallazgos-veredicto.mjs`, `ejecucion-autonoma.md`), no de memoria: cada hallazgo Critical, High o Medium que el coordinador corrigió o dio por bueno es `aceptados`; cada uno que descartó con evidencia (no aplica, ya cubierto, malentendido del revisor) es `rechazados`, y su porqué va en el reporte final. Lo que quedó en `para_despues` (también lo que marcó el script) no cuenta en ninguno de los dos y va a `pendientes` o a un issue. Low y opcionales no cuentan. Un hallazgo repetido en otra vuelta cuenta una vez. Sin revisión adversaria, el bloque va en `null`. Los falsos negativos no van aquí: se conocen después del cierre y los cruza la revisión semanal (`revision-semanal.md`, «Confiabilidad del revisor»), que busca el PR en `entregado`; por eso `entregado` nombra siempre el número del PR.
- **`calibracion` y `revision_ciega` van a nivel raíz y cuentan la primera pasada.** Con `--revision-ciega`, `defectos_solo_revision` = `solo_cumplimiento` + `solo_calidad`. Sin la bandera o sin juego, el bloque va en `null`.
- **`modo` es de un juego cerrado**, el mismo de la bitácora de anomalías: `contexto-memoria` (olvidó o malinterpretó lo que tenía en contexto o memoria), `instruccion-ignorada` (había una regla o instrucción y no se siguió), `tool-o-entorno` (falló una herramienta, el entorno o un servicio), `intencion-mal-leida` (se resolvió otra cosa que la pedida), `costo` (topes de gasto o de contexto), `prueba-falsa` (algo se dio por hecho o en verde sin evidencia, o la prueba no medía lo que decía) y `coordinacion` (se perdió algo entre sesiones, carriles o personas). Lo que no calza va como `sin-clasificar`; no se inventa un modo nuevo. `fallas_por_modo` suma por modo las fallas del build (las de `fallas_que_la_revision_no_vio` y las de `mal` que fueron una falla), y su total es al menos el número de elementos de `fallas_que_la_revision_no_vio`.
- Las fallas que la revisión no vio son el dato más útil: di qué clase de bug era y qué lo habría atrapado.
- **Un grep que habría atrapado algo se vuelve regla.** Si una falla (de la revisión, la CI, el e2e o producción) era código que nadie integró, o la habría visto un grep, va en `propuestas` con el grep completo y dónde corre: una fila más para la tabla de cableado de esa clase de fase (`applies_to: build-auto`) o un chequeo del repo (`applies_to: repo`). La revisión semanal las agrupa.
- **`paralelismo` se cuenta de lo que pasó, no de lo planeado**, al escribir la retro. `carriles` y `concurrencia_max` salen de `plan.md` y de las horas de cada carril; `vueltas_revision`, de las revisiones anotadas en la etapa 6; `conflictos_merge`, de los rebases y merges que pidieron resolver algo a mano hasta ese momento; los de la cola de merge no entran, y la tabla semanal lo dice. Las rondas de CI no van aquí: el hub ya las cuenta por PR (`ci_rounds`, cabezas distintas con corrida terminada) hasta el merge. El hub no guarda estos campos (de la retro solo conserva `kind`, las listas, las propuestas y `defectos_solo_revision`), así que su fuente es este `retro.yaml` del repo.
- **`propuestas_previas` se cuenta de la tabla del Frame**, fila por fila: `leidas` = aplicadas + no aplicadas. Un «sí» que no llegó a aplicarse cuenta como no aplicado y va en `mal` con su porqué. Sin retros previas, los tres en 0.

## Retro antes de encolar
El hub cierra solo un build entregado cuando el coordinador lleva 20 minutos sin reportar en la etapa 7, y ese cierre no lleva retro; después de ese cierre solo toma la retro tardía del coordinador, y no se puede reabrir. Por eso la retro no espera al merge:
1. **Antes de encolar el merge**, escribe en la carpeta del plan la retro mínima: `retro.yaml` con `kind`, `entregado` (con el PR), `pendientes`, `bien`, `mal`, `batallo`, `propuestas` y el `marcador` con lo que ya se sabe. Commitéala con el PR. Lo que solo se sabe tras el merge (el SHA, el reloj final) va en el reporte final.
2. **Al confirmar el merge**, manda `done` con `outcome` y esa `retro` (paso 2 de abajo), sin esperar nada más. Con `--alcance produccion`, el `done` va después de publicar y verificar; mientras tanto no dejes de reportar.
3. **Si el hub cerró primero**, manda igual ese `done` con la `retro`: el hub la guarda como retro tardía, una sola vez. Si responde `ignored: closed`, no lo reintentes ni busques otra vía: la retro queda en `retro.yaml` y en el reporte final, y el reporte dice que ese build no cuenta como cerrado con retro en el hub.

## Qué hacer
1. Escribe `retro.yaml` (antes de encolar el merge, como dice arriba) y complétalo con lo que se sepa al cerrar.
2. Al confirmar el merge (con `--alcance produccion`, al verificar la publicación), manda `retro` a sielay (`reporte-sielay.md`) junto con `status: "done"`, `stage: 7` y `outcome`. Si el campo `retro` del plugin no tiene lugar para `fases`, resúmelas en una línea del `summary` final («coordinador opus máx 140 K, 1 corte; carriles sonnet máx 90 K; revisión opus 60 K»). `retro` lleva también `defectos_solo_revision` (entero ≥ 0); si el plugin rechaza la llamada por ese campo, repítela sin él y pon `- Defectos que solo halló la revisión: N` en el `summary`. Además, siempre, una línea con `propuestas_previas` (`- Retros previas: 5 leídas, 3 aplicadas, 2 no`), porque el campo `retro` no la lleva.
3. Si el entorno publica artifacts, publica el marcador como una página de cifras con su fuente (de dónde sale cada número). Sin eso, el marcador va en el reporte final.
4. Escribe el reporte final estilo brief: primero lo que necesita a la persona (decisiones, momentos humanos, pendientes), luego lo que pasó. El reporte lista los hallazgos de `fuera-de-alcance.md` que piden issue y el conteo total; en chico, la sección «Fuera de alcance» va ahí mismo.
5. Commitea `retro.yaml` con los demás reportes del plan, según el modo de entrega.
