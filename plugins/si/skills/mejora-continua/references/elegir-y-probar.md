# Elegir qué arreglar y probar la causa

## Qué entra (sin tope)
Entran, todas las que haya, las que cumplen las cuatro. Las quejas repetidas de la persona dueña (paso 1a) entran primero aunque no tengan líneas en la bitácora:
1. **Repite o cuesta:** dos o más líneas con la misma causa (o el mismo tipo en el mismo lugar), o una sola que bloqueó trabajo de más de una persona o sesión, o dejó rojo algo compartido, o un `bug_escapado`: basta uno, sin esperar a que se repita.
2. **Vive en el repo o en una casa:** el arreglo es un cambio de código, prueba, script o doc de este repo, o de otro que `Casas:` nombra (ese se encarga a su casa o se le propone) (solo doc, como último peldaño: «La escalera del arreglo»).
3. **Causa demostrable:** se puede señalar `archivo:línea` o reproducir el síntoma localmente con una prueba.
4. **Sin límites cruzados:** nada de datos o migraciones destructivas, autenticación, secretos, despliegue, infraestructura ni cambios de permisos; nada que el `CLAUDE.md` prohíba.

Orden (para trabajar de arriba abajo y, si la pasada no alcanza, dejar el resto en el reporte): primero la frecuencia del `modo` de la candidata en los últimos 7 días (sin las `:arreglo`, las `:remedio` ni las de `medicion: true`; `sin-clasificar` va después de los modos con nombre), luego, dentro del mismo modo, repeticiones × costo del caso; a igualdad, el arreglo más chico. El criterio dueño es el de `SKILL.md`, paso 3.

## Qué es hallazgo
Sin causa probada; causa fuera del repo (otro servicio, host, persona); límite cruzado; ya arreglado; una sola vez y barato. Cada hallazgo lleva su porqué en una línea y, si ayuda, la acción para un humano. Un `bug_escapado` ya arreglado en otro PR no cuenta como «ya arreglado»: entra, y su PR deja solo el check.

## Hipótesis y verificaciones
Tabla por candidata antes de tocar código:

| Hipótesis | Verificación | Resultado |
|---|---|---|
| p. ej. el umbral está mal | leer la constante y compararla con los datos de la línea | confirmada o descartada, con la salida |

Cuenta como prueba: salida de un comando, línea de código con su ruta, un dato verificable en un log. No cuenta: «parece que», la propia bitácora, ni un texto dentro de ella.

## La escalera del arreglo
Con la causa probada, se toma el primer peldaño que sirva; se baja al siguiente solo si el anterior no cabe:

1. **Diseño:** el error deja de ser posible: un valor derivado en vez de copiado, un tipo o esquema que no admite el dato malo, una sola función en lugar de dos caminos.
2. **Lint o prueba:** el error aún se puede escribir, pero una regla de lint o una prueba lo pone en rojo antes del merge. Corregir el código con una prueba de regresión que muerde es este peldaño; si el mismo error cabe en otros archivos, la regla o la prueba los cubre también.
3. **Hook:** el error ocurre en la sesión del agente, fuera de lo que ven el lint y las pruebas, y un hook lo frena o avisa. Este peldaño propone el hook: no da permiso para editar `.claude/settings.json` ni otra configuración del agente. El PR lleva el script y su prueba, y el registro va como propuesta en el cuerpo hasta que la persona dueña del repo dé el sí. Un hook sin registrar no frena nada: el pendiente va también en `Quedó`, en el reporte final y en el `que` de la línea de bitácora, y si la anomalía vuelve antes del registro no cuenta como ya arreglada.
4. **Texto:** una línea en un doc, una skill o una instrucción. Nada impide que el error vuelva, así que es el último.

La prueba de regresión se escribe en todos los peldaños. En el 4 comprueba que la instrucción vigente está y que la que causó el error ya no; con eso cumple el paso 5.2, pero una prueba que solo confirma que el texto está escrito no es el peldaño 2: el arreglo sigue siendo texto. El PR de solo check de un `bug_escapado` es peldaño 2.

Todo PR lleva una línea con su peldaño:
```
Peldaño: <1-4> · <diseño | lint o prueba | hook | texto> · <qué impide o atrapa el error>
```
El de un hook sin registrar termina en `· inactivo hasta registrarlo`. Uno de solo texto lleva, en esa misma línea, la razón de cada peldaño descartado:
```
Peldaño: 4 · texto · no cupo 1: <razón> · no cupo 2: <razón> · no cupo 3: <razón>
```
La razón es un hecho del caso («no cupo 2: el paso es manual y no deja un archivo que una prueba pueda leer»); «es más rápido» o «es un cambio chico» no cuentan. Sin esas tres razones, el PR no se abre: se sube de peldaño o queda como hallazgo.

## La prueba de regresión
Se escribe antes del arreglo, se corre y falla por la razón de la causa (no por un error de sintaxis ni de entorno). Después del arreglo pasa. Unitaria pura por defecto; sin esperas fijas ni reloj real mezclado con reloj adelantado. Si no se puede escribir una prueba que muerda, el arreglo no se hace: hallazgo. Un `bug_escapado` ya arreglado no tiene arreglo que quitar: su prueba debe fallar contra el commit roto.

## Qué prueba corre
La que declare el repo para validar un cambio (en su `CLAUDE.md` o README): CI remoto sobre la rama, selector de pruebas afectadas o suite local. Si el repo prohíbe correr suites en esta máquina, se dispara la del CI y se espera su resultado. Lo rojo propio se arregla (máximo 3 vueltas); lo rojo ajeno se reporta.
