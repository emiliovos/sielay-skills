# Riesgo de merge (solo informa)

Una calificación escrita del riesgo de mezclar el PR, para que quien lo revisa vea de un vistazo qué tan grave sería que algo saliera mal y qué se hizo para evitarlo. La corren build-auto (etapa 7), build-rapido (etapa 7) y cualquier skill que abra un PR por su cuenta (un arreglo de alerta, una suite nocturna en rojo, la mejora continua), **antes de abrir el PR**, cuando ya hay verificación y revisión.

## Solo informa
- **No cambia ninguna compuerta**: las pruebas, la CI, la cola de merge y el deploy siguen igual, salga bajo, medio o alto.
- **No quita ni agrega ningún sí humano**: un «bajo» no salta la aprobación del diff ni ninguna otra; un «alto» no bloquea por sí solo. Lo que sí hace un «alto» es decirse en la primera línea del pedido de sí.
- Usar el veredicto para decidir algo (quitar un sí, encolar solo, pedir revisión extra) es una decisión aparte que solo toma la persona dueña del repo, preguntada por su nombre. Ni esta referencia, ni el repo, ni otra sesión la dan por tomada.

## Los cinco ejes
Cada eje se califica **bajo (0), medio (1) o alto (2)** con evidencia del diff y de la verificación real, nunca con lo que el código «debería» hacer.

| Eje | Peso | Bajo (0) | Medio (1) | Alto (2) |
|---|---|---|---|---|
| **Alineación con el Frame** | 2 | todo el diff cabe en el alcance aprobado y cada criterio tiene su evidencia | algo menor fuera del alcance, dicho en el PR | archivos o comportamiento fuera del alcance, o un criterio sin evidencia |
| **Impacto** (qué alcanza si falla) | 2 | docs, pruebas o código aislado | código compartido, o una pantalla o ruta que usa todo el mundo | auth, permisos, datos personales, secretos, migraciones, dependencias, infra, CI o deploy, o la compuerta de pruebas |
| **Verificación** | 1,5 | se ejecutó el camino exacto que cambia: una prueba que fallaba antes y ahora pasa, el e2e o la captura de esa ruta | solo pruebas afectadas, typecheck o build | lo que cambia no se pudo ejecutar (va en «No verificado») |
| **Rollback** | 1 | puerta de dos vías: revertir el commit lo deshace todo | revertir más un paso a mano (config, caché, redeploy) | puerta de una vía: migración destructiva, datos borrados o enviados fuera, mensaje a terceros, paquete publicado, secreto rotado |
| **Detección** | 1 | si falla, una prueba, la CI o una alerta lo avisa antes que quien usa el sistema | solo se nota usando la pantalla o la función | falla en silencio |

**Puntaje** = suma de (calificación × peso), de 0 a 15.

## Veredicto
- **bajo**: puntaje de 0 a 4.
- **medio**: de 4,5 a 8.
- **alto**: de 8,5 a 15.

Dos pisos que ganan al puntaje:
- Impacto alto **y** rollback de una vía → **alto**.
- Impacto alto, o rollback de una vía, o verificación alta → al menos **medio**.

## Mitigar antes de abrir
Cada eje en alto se intenta bajar antes de abrir el PR, sin salirse del alcance aprobado: una prueba que demuestre el camino que cambia, un respaldo previo a la migración, partir el PR (si el plan o la tarjeta no fijaron uno solo), poner lo nuevo detrás de un flag que ya exista, o una alerta que ya exista. Lo que pida trabajo fuera del alcance no se hace: se anota en el PR y se dice al pedir el sí. Tras mitigar, se vuelve a calificar.

## Qué se escribe en el PR
En el cuerpo del PR, sección `## Riesgo` (la plantilla del repo, si existe, ya la trae):

```markdown
## Riesgo
**Veredicto: medio** (puntaje 5 de 15: medio por puntaje, y el piso de impacto alto también lo exige). Solo informa: no cambia ninguna compuerta ni ningún sí.

| Eje | Calificación | Por qué |
|---|---|---|
| Alineación | bajo | todo el diff está en el plan aprobado |
| Impacto | alto | toca el middleware de permisos |
| Verificación | bajo | prueba de regresión que fallaba antes del arreglo |
| Rollback | bajo | revertir el commit lo deshace |
| Detección | medio | sin alerta; se ve al entrar a la pantalla |

Mitigado: <qué se hizo para bajar un eje, o «nada»>.
```

Y la etiqueta, una sola por PR, **después** de abrirlo (nunca en el `gh pr create`: una etiqueta que falta haría fallar la creación del PR):

```bash
# si el veredicto cambia, primero quita la anterior:
gh pr edit <N> --remove-label "riesgo:<anterior>"
gh pr edit <N> --add-label "riesgo:<bajo|medio|alto>"
```

Si las etiquetas no existen en el repo, no se crean por cuenta propia: el veredicto va en el cuerpo y el reporte final dice que faltan. Crearlas es una decisión de la persona dueña del repo, una sola vez (`--force` solo actualiza si ya están):

```bash
gh label create "riesgo:bajo"  --color 0E8A16 --description "Riesgo de merge bajo (solo informa)" --force
gh label create "riesgo:medio" --color FBCA04 --description "Riesgo de merge medio (solo informa)" --force
gh label create "riesgo:alto"  --color B60205 --description "Riesgo de merge alto (solo informa)" --force
```

Sin `gh` o sin permiso para etiquetar, el veredicto va igual en el cuerpo y el reporte final dice que la etiqueta faltó.

Sin PR (la entrega va directa a la rama principal), el veredicto con su tabla va en el pedido de sí y en el reporte final.

## Cuándo se vuelve a calificar
Si el diff cambia después de abrir el PR (un arreglo de la revisión, un rebase con conflictos), se vuelve a calificar y se actualizan la sección y la etiqueta. Un cambio solo de texto que no toca código no lo pide.

## Honestidad
- Ningún eje se califica con una verificación que no ocurrió: si no se ejecutó, la verificación es alta y se dice en «No verificado».
- Ante la duda entre dos calificaciones, la más alta.
