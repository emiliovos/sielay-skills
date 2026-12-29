# Contrato de cierre — formato, valores por defecto y reglas

Referencia del Paso 0.2 de `checkpoint`. Léela cuando el repo no tenga la sección `## Cierre de sesión`, cuando la tenga con excepciones por repo, o cuando dudes qué valor aplica.

## Formato

```
## Cierre de sesión
- Estado: <ruta del archivo de estado> | journals
- Push: rama+PR | main directo | no pushear
- Handoff: <ruta de archivo> | estado | pantalla
- Reporte: <ruta con {AAMMDD} y {terminal}>[; corte HH:MM <zona IANA>][; fuera de <host>: link <dirección>] | no
- Wiki: <ruta de la wiki dentro del repo>
- Bitácora: git | log.md
- Skills: <ruta de las skills del repo>
- Docs al terminar: obligatorio | no
- Autorizaciones: <prefijo del id>[; herramienta <nombre>][; también <prefijo>, <prefijo>]
```

`Wiki`, `Bitácora`, `Skills` y `Docs al terminar` son opcionales; sin ellas, el Paso 2 no revisa wiki ni skills. Lo que hacen está en la sección «Wiki».

La línea `Autorizaciones` es opcional y dice cómo cita el repo un sí verificable: el prefijo del id (el número va pegado: `<prefijo>12`), la herramienta que lo verifica y otros prefijos que también cuentan como id (`<prefijo>` seguido de cualquier texto sin espacios). Sin ella, `--verificar` no revisa aprobaciones. Cada prefijo va sin espacios y una parte que no se entiende es error:

```
- Autorizaciones: ok-; herramienta verificar_ok; también ticket:, correo:
```

La línea `Reporte` es opcional; sus partes van separadas por `;`:
- **Ruta:** un `.md` dentro del home (absoluta o con `~/`), sin `..` ni carpetas o archivos ocultos; si ya existe, debe ser un archivo normal (no un symlink), y la carpeta, ya resuelta, debe quedar dentro del home. `{AAMMDD}` es el día del reporte y `{terminal}`, el nombre de la sesión.
- **`corte HH:MM <zona>`:** el reporte de un día junta lo que pasó desde el corte del día anterior hasta su corte: con `corte 08:00`, lo de las 08:00 del 26 a las 07:59 del 27 va al reporte del 27, que se lee esa mañana. `00:00` no vale (es lo mismo que sin corte). Sin corte, el día es la fecha local y la hora sale en la zona del proceso.
- **`fuera de <host>`:** el nombre corto del host, sin dominio; se compara sin mayúsculas.
- **`fuera de <host>: link <dirección>`:** si la sesión corre en otro host (se compara el `hostname` corto), no se escribe nada: el bloque se manda por mensajería entre sesiones a esa dirección, y quien la atiende lo pega en el archivo.

```
- Reporte: ~/handoffs/dia-{AAMMDD}/reportes/{terminal}.md; corte 08:00 America/Mexico_City; fuera de srv1: link ana/srv1/coord
```

Si unos repos se pushean distinto que otros (p.ej. el repo del proyecto va por PR y los repos de docs y planes van directo a main), agrega excepciones a la línea `Push` después de `;`, nombrando cada repo por la carpeta raíz de su checkout:

```
- Push: rama+PR; proyecto-docs, proyecto-planes: main directo
```

El primer valor aplica a todo repo que no esté nombrado. Puede haber varias excepciones separadas por `;` (`- Push: rama+PR; docs, plans: main directo; sandbox: no pushear`). Cada repo aparece una sola vez.

Ejemplo (repo que cierra en un solo archivo y trabaja en main):

```
## Cierre de sesión
- Estado: docs/estado-y-siguiente-paso.md
- Push: main directo
- Handoff: pantalla
```

## Valores

| Valor | Significado | Por defecto (el repo no dice nada) |
|---|---|---|
| **Estado** | `<ruta>`: bitácora y estado van solo a ese archivo. `journals`: bitácora en `docs/journals/YYMMDD-<slug>.md` | `journals` |
| **Push** | `rama+PR` · `main directo` · `no pushear`, con excepciones por repo después de `;` | `rama+PR` para todos los repos |
| **Handoff** | `<ruta>`: ese archivo. `estado`: dentro del archivo de estado. `pantalla`: solo en el chat | Si `Estado` es una ruta: `estado` (dentro de ese archivo). Si no: `HANDOFF.md` en el plan activo; si no hay plan activo o está fuera del repo o es de solo lectura, `pantalla` |
| **Reporte** | `<ruta>` (con corte y link opcionales): el bloque de reporte se agrega ahí, en todos los modos. `no`: no hay reporte | `~/handoffs/reportes/{AAMMDD}-{terminal}.md`, fecha local, sin corte |
| **Wiki** | `<ruta>`: la wiki del repo (método Karpathy); el Paso 2 la mantiene y la revisa con `scripts/wiki-lint.mjs`. Tiene que quedar dentro del repo | sin wiki |
| **Bitácora** | `log.md`: entrada en `<wiki>/log.md` por cada cambio. `git`: la historia sale de git y no se exige `log.md` (un `log.md` compartido choca en la merge queue) | `log.md` |
| **Skills** | `<ruta>`: skills del repo que se actualizan cuando la sesión cambió cómo se hace algo | sin skills |
| **Docs al terminar** | `obligatorio`: si la sesión editó código, crons o planes, no cierra sin decir qué actualizó en la wiki o la skill, o por qué no hacía falta | `no` |
| **Autorizaciones** | `<prefijo>[; herramienta <n>][; también <p>, …]`: `--verificar` lista cada id citado con ese prefijo (para verificarlo con la herramienta) y cada frase de aprobación sin id | sin revisión de aprobaciones |

## Reglas

- **Solo hay dos caminos: la sección exacta o los valores por defecto.** Sin la sección, el contrato son los valores por defecto, aunque el `CLAUDE.md` hable del cierre en texto libre: **nunca deduzcas valores de la prosa**. Si el `CLAUDE.md` parece describir un cierre distinto (otro archivo de estado, trabajo en main, handoff en otro lado), **antes de escribir nada** pregunta en una línea si usas los valores por defecto o si el usuario prefiere agregar la sección; no decidas solo.
- **Reemplaza, nunca suma.** Cada valor que el repo define sustituye por completo al valor por defecto. Si `Estado` es una ruta, **no** se escribe `docs/journals/` ni `codebase-summary.md` ni ningún otro doc "además de". Si `Handoff` es `estado` o `pantalla`, **no** se crea `HANDOFF.md`. Con `Estado` en una ruta, `HANDOFF.md` solo existe si el repo lo pide con `Handoff: <ruta>`. Los valores que la sección no menciona usan el valor por defecto de la tabla.
- **Rutas de solo lectura** (las que el `CLAUDE.md` marque así, o cualquier carpeta fuera del repo que no sea tuya) **nunca se escriben**, aunque sean "el plan activo".
- **Publicar no es pushear:** si el repo publica con un script propio (p.ej. `deploy/publicar.sh`) o con un deploy, checkpoint **nunca lo corre**. Solo lo menciona en el handoff como paso pendiente del usuario.
- **Excepción que no existe:** si una excepción de `Push` nombra un repo que no está en este host, dilo; no adivines a cuál se refería.
- **Modo `continuar`:** el contrato se resuelve igual, pero solo se usa para saber dónde está el repo y su flujo; `continuar` no escribe estado ni docs y no pushea. Escribe el handoff en `~/handoffs/<sesion>.md` (con su puntero) y el reporte (Paso 6), y en pantalla deja solo la línea para pegar (ver el SKILL.md).
- **El reporte solo agrega.** Nunca reescribe ni borra bloques anteriores, y se escribe solo con `scripts/reporte.mjs`. El script redacta secretos con las mismas reglas que el inventario y conserva los nombres legibles largos (build_id, ramas); una frase larga solo en minúsculas con guiones no se redacta, así que no se anotan contraseñas en el reporte.

## Wiki

Formato que usa el Paso 2 cuando la wiki no trae su propio `schema.md`. Si lo trae, manda el `schema.md`.

**Página.** Archivo kebab-case; `name` es igual al nombre del archivo. Encabezado obligatorio con siete claves: `title`, `category`, `last_reviewed` (AAAA-MM-DD), `status` (`active`, `stale` o `archived`), `name`, `description` (una línea para decidir si la página sirve) y `metadata.type` (`user`, `feedback`, `project` o `reference`). Se recomiendan `sources` (rutas a las fuentes) y `related`, que va en ambos sentidos: si A lista a B, B lista a A.

```markdown
---
title: <título>
category: feedback
last_reviewed: 2026-12-14
status: active
name: <nombre-del-archivo>
description: <una línea>
metadata:
  type: feedback
sources:
  - docs/<fuente>.md
related:
  - <otra-pagina>
---

## TL;DR
2 a 4 frases; lo nuevo se integra aquí.

## Why
## How to apply
## Cross-References
```

**`index.md`.** Una línea por página, `- [Título](ruta.md) — gancho`, de 200 caracteres o menos. El mismo tope aplica a los renglones de `MEMORY.md`. Una página archivada sale del índice y no se borra.

**`log.md`** (solo con `Bitácora: log.md`). Solo agrega, lo más nuevo al final:

```
## [AAAA-MM-DD HH:MM] ingest|query|lint|create|archive | <qué>
- Pages touched: <página>, <página>
- Result: <una línea>
```

En un repo que ya lleva bitácora en `docs/journals/`, la wiki usa `Bitácora: git`: `log.md` no se vuelve un segundo journal.

**Revisión.** `wiki-lint.mjs --repo <raíz>` solo avisa y sale con 0: claves que faltan, `name` distinto del archivo, páginas fuera de `index.md`, ligas rotas, `related` sin vuelta, renglones largos de los índices y, con `log.md`, el formato y la entrada de hoy. `raw/` no se revisa. Con `--semanal` agrega páginas huérfanas y viejas (`last_reviewed` de más de 90 días; `--dias N` lo cambia). La revisión de los lunes es un cron del repo que corre `wiki-lint.mjs --repo <raíz> --semanal` y deja el reporte donde el repo diga; checkpoint no crea ese cron.
