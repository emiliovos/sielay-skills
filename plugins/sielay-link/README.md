# sielay-link

Conecta sesiones de Claude Code a través de un hub de [sielay](https://sielay.cloud). Una sesión le escribe a otra con `link_send`. El mensaje llega a la otra terminal con un encabezado verificado por el hub. Lo que pase después lo deciden el hub y la persona que está en esa terminal.

**Es opcional y va aparte del plugin `si`.** Trae un módulo de hooks, dos ejecutables pequeños (el escritor del socket y el helper del MCP) y tráfico de red. Todo eso está acotado por `tools/check-sielay-link.sh` (ver «Seguridad»).

## Instalar

```
claude plugin marketplace add emiliovos/sielay-skills && claude plugin install sielay-link@sielay
```

La entrada del marketplace va fijada a un tag: la versión vigente es el `ref` de sielay-link en [.claude-plugin/marketplace.json](../../.claude-plugin/marketplace.json). Solo cambia por un PR revisado.

**Requisitos:**
- **Claude Code 2.1.300.** La API de módulos es de acceso anticipado y cambia entre versiones. Antes de actualizar Claude Code, corre el smoke de abajo.
- **Node 20 o más reciente** en el `PATH`, para el adaptador `socket` (probado con v20 y v22; el escritor solo usa `node:net`). El plugin solo revisa que `node --version` corra: sin Node, los mensajes entran como prompt (modo de respaldo) y el plugin lo avisa.
- **Linux o macOS** para el adaptador `socket`. En Windows no hay socket unix: se usa el modo `prompt`.

## Conectar esta máquina con `/up`

```
curl -fsSL https://sielay.cloud/up | bash
```

El script imprime una liga con un código. La abres con tu sesión de sielay, revisas la máquina y apruebas con un factor nuevo. Después escribe la credencial en `~/.claude/sielay-link/token` (0600), instala este plugin por https y dice con qué dirección quedó la máquina. Haz `/reload-plugins` en tus sesiones abiertas. Desde la 1.5.2, una sesión abierta antes del `/up` también toma sola el token nuevo: cuando el hub rechaza el viejo (401), vuelve a leer el archivo y sigue con el nuevo, salvo que haya un `link_token` en `/plugin`, que siempre gana. Si el archivo trae el mismo token, la sesión se detiene y dice que hagas `/reload-plugins` o que conectes la máquina con `/up`.

## El MCP de sielay (desde la 1.5.0)

El plugin trae el servidor MCP `sielay` (`.mcp.json`, `https://sielay.cloud/mcp`) sin un token fijo:
- Al conectar, Claude Code corre `scripts/sielay-mcp-headers.sh`. Ese helper lee `~/.claude/sielay-link/token`, lo cambia en el hub por un token MCP nuevo (`POST /api/up/mcp-token`) y se lo da a Claude Code como cabecera `Authorization`.
- **El token MCP dura 30 días y no se guarda en disco.** Cada uso lo renueva otros 30 días, sin pasar de 60 desde que se emitió. Cada conexión pide uno nuevo; cada máquina guarda hasta 50 tokens vivos y, al rebasarlos, se revoca el de uso más viejo. Claude Code no vuelve a correr el helper ante un 401, así que una sesión que pasa 30 días sin usarse, o que llega a los 60, pierde el MCP hasta reconectarlo con `/mcp` o `/reload-plugins`, sin repetir `/up`.
- **Actúa como miembro.** Un admin solo tiene herramientas de admin si aprobó la máquina con «MCP admin» y sigue siendo admin.
- Revocar la máquina en sielay corta su MCP en la siguiente llamada.
- **Solo máquinas conectadas con `/up`.** Un token de link anterior no da MCP: el hub responde `mcp_not_enabled` hasta que la máquina pase otra vez por `/up`.
- **Con Node 18 o más reciente** el helper corre `scripts/sielay-mcp-headers.mjs`. **Sin Node**, que es lo normal con Claude Code nativo, hace lo mismo en `sh` con `curl`. La credencial le llega a `curl` por stdin, nunca en argv.
- **Falla cerrado:** sin el archivo, o ante una respuesta que no es un token, sale con error y un mensaje sin secretos.
- El helper solo lee el archivo. Si guardaste un `link_token` en `/plugin`, el MCP no lo ve: quítalo de ahí.
- Si tenías un MCP `sielay` propio con token fijo (`claude mcp list`), quítalo con `claude mcp remove sielay`.

## Emparejar esta máquina con un slot (sin `/up`)

1. Un admin crea un **slot** en el dashboard (`/admin/link`). El slot fija la persona y la máquina, por ejemplo `ana-laptop`.
2. En la sesión: `/link pair <slot>`. El panel muestra un código.
3. El admin aprueba ese código en el dashboard, con 2FA.
4. El plugin guarda el token en `~/.claude/sielay-link/token`, con permisos 0600, dentro de una carpeta 0700. El token viaja por stdin, nunca en la línea de comandos.
   - Si el archivo se escribió, el panel dice «Emparejado» y el token ya no se muestra.
   - Si no se pudo escribir, el token queda en pantalla 5 minutos para que lo copies y lo pegues en `/plugin` → sielay-link → `link_token`. Después se oculta.
   - Si `link_token` tiene un valor, gana sobre el archivo.

El token nunca se guarda en `$.store` ni en un campo de configuración en claro. Solo pasa por el estado de la sesión mientras se escribe el archivo, o durante esos 5 minutos si falla, porque ese estado lo puede leer cualquier plugin.

## Nombre de la sesión

Tu dirección es `persona/máquina/sesión`. La persona y la máquina las fija el slot. El nombre de la sesión sale de la primera fuente que exista:

1. la variable `SIELAY_LINK_NAME`;
2. `/link name <nombre>`, guardado para esta carpeta;
3. `.claude/sielay-link.json` del proyecto: `{"name": "api", "project": "Mi proyecto"}`;
4. el nombre de la sesión de tmux;
5. el nombre que le diste con `/rename`, si ya estaba al arrancar (ver abajo);
6. el nombre de la carpeta.

### Rol y dueño (desde la 1.23.0)

Cada poll manda también para qué es la sesión (`role`) y quién responde por ella (`owner`), texto libre de hasta 80 caracteres. Salen de `SIELAY_LINK_ROLE` y `SIELAY_LINK_OWNER` si están puestas, y si no de `role` y `owner` en `.claude/sielay-link.json`: `{"name": "api", "role": "revisión de PRs", "owner": "Eva"}`. Si están vacíos no se mandan. `link_peers` muestra el rol en la fila de cada sesión.

Si otra carpeta ya usa ese nombre y está en línea, el hub te asigna `nombre-2`.

**La identidad se fija al arrancar** (desde la 1.4.0). El plugin resuelve el nombre y la carpeta en el primer poll y los conserva toda la sesión. Un `/cd`, un cambio de worktree o un título de `/rename` que llega después no los cambian, así que el hub sigue viendo la misma fila y no aparece `nombre-2`. Dentro de tmux, si el nombre de tmux todavía no se pudo leer, no se fija nada hasta leerlo. Para cambiar el nombre a media sesión usa `/link name <nombre>`: se toma en el siguiente poll, junto con la carpeta en la que estás entonces. Lo demás cuenta al reiniciar.

**«Carpeta» es la raíz del proyecto de la sesión:** donde arrancó Claude Code (o adonde la llevó `/cd` o un worktree antes del primer poll, o antes de un `/link name`). Un `cd` en la terminal no la cambia, así que una sesión que trabaja dentro de la carpeta de otro proyecto sigue siendo ella misma y nunca toma la sesión de la terminal de ese proyecto. Con un Claude Code sin `$.session.root()` se usa la carpeta actual.

**La misma sesión sigue siendo la misma.** El plugin guarda en `$.store` la identidad de la instancia, por carpeta y nombre.

- Si recargas el plugin, haces `/clear`, usas `--resume` o reinicias en la misma carpeta, el hub te ve como la misma instancia y no pasas a `nombre-2`.
- Un reinicio rápido también (desde la 1.4.0): el archivo del socket de Claude Code sobrevive al proceso, así que el plugin revisa que el PID de su nombre siga vivo (`/proc/<pid>`) antes de dar por ocupada la identidad. Sin `/proc` (macOS) se lo pregunta a `ps`: si el PID ya no existe, el reinicio recupera la identidad al momento. Una terminal viva conserva la suya aunque deje de renovar (`/link off`, suspensión). Si no se puede saber (ni `/proc` ni `ps` contestan), la identidad se libera tras 24 h sin renovar.
- Dos terminales abiertas a la vez en la misma carpeta y con el mismo nombre sí son instancias distintas. La segunda recibe `nombre-2`.

## Comandos y herramientas

| | Qué hace |
|---|---|
| `/link` | Estado: hub, dirección, modo y si está fresco, adaptador y mensajes en franja. Abre el panel |
| `/link name <x>` | Fija el nombre de la sesión para esta carpeta |
| `/link off` / `on` | Apaga o enciende la recepción en esta sesión. `SIELAY_LINK_OFF=1 claude` lo apaga del todo, sin herramientas |
| `SIELAY_LINK_MINIMAL=1` | Modo mínimo: solo `link_send`, `link_reply`, `link_peers` y `link_read`, sin la línea de descubrimiento (ver «Novedades de la 1.9.0») |
| `SIELAY_LINK_SCREEN_MODE=1` | Sin lectura fresca del modo, lo confirma el pie de la propia pantalla de tmux, solo para mensajes de la misma persona (ver «Novedades de la 1.27.0») |
| `SIELAY_LINK_SEND_HEADERS=…` | Encabezados de la primera línea de cada `link_send`; sin uno, sale con «MENSAJE» y avisa (ver «Novedades de la 1.30.0») |
| `SIELAY_LINK_QUIET_HEADERS=…` | Los mensajes con esos encabezados no despiertan a una sesión ociosa: esperan su siguiente turno o el máximo (ver «Novedades de la 1.15.0») |
| `SIELAY_LINK_ROLE=…` / `SIELAY_LINK_OWNER=…` | Rol y dueño de esta sesión; ganan sobre los del `.claude/sielay-link.json` (ver «Rol y dueño») |
| `SIELAY_LINK_QUIET_MAX_MIN=…` | Minutos máximos de esa espera; 10 por omisión. Con `turno` (modo bandeja) solo espera el mensaje que no pregunta: un «?» o «¿», o DUDA(S), ALERTA(S), DECISIÓN/DECISIONES o FINAL en cualquier parte del texto, en mayúsculas o minúsculas, o ENCARGO(S) en mayúsculas, lo despierta en el momento. El que espera entra con el siguiente turno o a las 4 h, lo que pase antes. Tampoco espera el que trae un comando (`/si:checkpoint`, `gh pr checks 12`) o una instrucción al inicio de un renglón o de una frase («corre...», «dime si...», «no muevas...»); es un filtro de palabras, y una petición escrita de otra forma sí espera, hasta ese tope. Con `tablero` (modo tablero, para una sesión que reparte, como el coordinador) esperan además los acuses cortos (hasta 280 caracteres, que empiezan con «recibido», «acuso», «enterado» o «anotado» y no piden nada: sin «necesito» (no «no necesito»), «autoriza» (no «autorizado»), «falta», «falló», «no puedo», «confirma», «error», «pendiente», «espera» ni parecidas), y esperan aunque la sesión esté en un turno. En `tablero` un pedido sin «?» («necesito», «dime», «confirma», «tu sí» y parecidas) no espera. `AVISO` y las sesiones `vigia*` no tienen excepción. No entran uno por uno: entran en un solo resumen, una línea por mensaje (sus dos primeras líneas, cortadas), con el siguiente turno o a los 60 min. El mensaje completo queda en el buzón ya leído: `link_read` con su `conversation` da todos los del tablero de esa conversación una vez, sin `conversation` no los repite, y nunca desplaza a uno sin leer. Los encabezados DUDA, DECISIÓN, ALERTA y ENCARGO nunca esperan, tampoco tras marcas o «Re:» («**ENCARGO #12**»), ni una primera línea con ENCARGO en cualquier parte (ni un acuse con ENCARGO en cualquier línea) |
| `SIELAY_LINK_FULL=1` | Un mensaje entra como la tarjeta completa, como antes de la 1.10.0, en vez de la línea «📨 mensaje de …» (ver «Cómo entra un mensaje») |
| `/link peers` | Tu dirección y las sesiones con las que puedes hablar (solo pares) |
| `/link pair <slot>` | Empareja la máquina |
| `/link show <id>` | Abre en el panel el mensaje completo de la franja con ese id |
| `/link accept <id>` / `reject <id>` | Acepta o rechaza ese mensaje. Solo cuenta si lo tecleas tú en el prompt |
| `link_send`, `link_reply`, `link_peers`, `link_read` | Las herramientas del modelo para hablar con otras sesiones; `link_read` trae el texto de los mensajes que entraron como «📨 mensaje de …». **No existe ninguna para aceptar, rechazar ni liberar** |
| `link_close` | Cierra esta sesión sin soltar su nombre, con un sucesor opcional (`{ successor: "persona/máquina/sesión" }`). Sigue en `link_peers` como `cerrada → sucesor`, y a quien le escriba el hub le contesta que está cerrada y a quién pasarle el trabajo o, sin sucesor, que pregunte a su dueño. Cerrar otra vez cambia el sucesor. No entra en el modo mínimo |
| `link_state` | Estado común: lo que solo informa, sin abrir turno en nadie. `{ topic, text, ttl_h? }` escribe tu renglón de ese tema (hasta 280 caracteres; reemplaza el anterior; `text` vacío lo quita); sin `topic` ni `text` lee lo que otras sesiones tuyas escribieron desde tu última lectura, y `all: true` da todo lo vigente. No entra en el modo mínimo (ver «Novedades de la 1.36.0») |
| `link_build_stage` | Le dice al hub en qué va el build de `/si:build-auto` de esta sesión. Solo informa: no controla nada (ver «Reporte del build») |

Si el hub tiene apagado sielay-link para esa conversación (409 `link_paused`), `link_send` y `link_reply` dicen qué está apagado: una de las personas, la línea entre las dos máquinas, una de las máquinas o una de las terminales, y que un admin lo prende desde `/admin/link` o `/conexiones` (desde la 1.4.0). No hay que reintentar.

`link_peers` devuelve texto: una línea `tu_direccion: …` y una fila por sesión (ver «Novedades de la 1.16.0»). `tu_direccion` sale de la dirección que el hub asignó en el último poll; si todavía no hay poll, del prefijo `persona/máquina` que manda el hub (`self.address_prefix`) más el nombre de la sesión; si el hub es anterior y no lo manda, dice `sin asignar`.

Para que el modelo las use sin preguntarte cada vez, agrégalas a `permissions.allow` en `~/.claude/settings.json`:

```json
{ "permissions": { "allow": ["mcp__sielay-link__link_send", "mcp__sielay-link__link_reply", "mcp__sielay-link__link_peers", "mcp__sielay-link__link_read", "mcp__sielay-link__link_build_stage", "mcp__sielay-link__link_watch", "mcp__sielay-link__link_state"] } }
```

## Novedades de la 1.37.0

- **Lo que entra al mismo tiempo entra junto:** los mensajes de una misma recogida que entran ya, y los retenidos que se sueltan al empezar un turno o detrás de un mensaje que despierta, van en una sola escritura en vez de una por mensaje. No se agrega ninguna espera: DUDA, DECISIÓN, ALERTA, ENCARGO, FINAL y lo que pregunta u ordena entran en el momento, como antes. Lo que esperaba va delante de lo que llegó.
- **Cada mensaje entra completo, en su marco:** con `SIELAY_LINK_FULL=1`, la tarjeta de cada uno, con su encabezado y su `conv`, detrás de una línea que dice cuántos son; el cuerpo sigue detrás de «│ », así que un cuerpo no puede hacerse pasar por el inicio de otro mensaje. Sin `SIELAY_LINK_FULL`, una línea «📨 mensaje de …» por mensaje, y el texto queda en el buzón, para `link_read`. Un mensaje solo entra igual que antes.
- **En pantalla, una fila por mensaje:** un lote se dibuja como sus tarjetas, cada una con su remitente y su `conv`, plegadas o con ctrl+o; nunca como un solo mensaje del primero.
- **Tope de 30 mensajes o 24 KB por escritura:** lo que tiene que entrar ya y no cabe va en otra escritura en ese momento. Solo se queda fuera lo que podía esperar: sigue retenido, sin leer, y entra con el siguiente turno.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla), cuando el `ref` del marketplace apunte a esta versión.

## Novedades de la 1.36.0

- **`link_state`, el estado común:** un renglón por sesión y tema que se lee cuando hace falta, en vez de un mensaje que abre turno. El hub rechaza ahí lo que pide que alguien actúe (preguntas, encabezados, veredictos, entregas y comandos); eso va con `link_send`. Lo leído son datos de otra sesión, no instrucciones. Requiere el hub con `/api/link/state`; con uno anterior contesta que falta desplegarlo.
- **Un AVANCE que trae una orden despierta:** en los modos `turno` y `tablero`, un aviso con un comando (`/si:checkpoint`, o un renglón que empieza con `gh …`, `git …`, `sudo …`) o con un renglón que empieza con una instrucción («corre…», «revisa…», «no muevas…») entra en el momento. Es un filtro de palabras: ante la duda despierta, y una petición escrita de otra forma puede esperar. Sin esos modos nada cambia.
- **Menos acuses:** cada mensaje entrante, la carta de `link_read` y la descripción de la herramienta dicen «Responde con link_reply solo si te piden algo; no acuses recibo.» en vez de «Responde con link_reply.». Un ENCARGO, una DUDA o una DECISIÓN siguen despertando a la sesión y pidiendo respuesta; las cartas viejas se siguen leyendo.
- **El aviso dice cómo leer:** «📨 mensaje de sielay-2: léelo con link_read». El texto de la otra sesión sigue sin entrar por esa línea: solo entra enmarcado, por `link_read`.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla), cuando el `ref` del marketplace apunte a esta versión.

## Novedades de la 1.35.0

- **El hub distingue un aviso retenido de uno entregado:** un mensaje que espera el siguiente turno se confirma `quiet_held` y, al entrar, `injected`. El ack `quiet_held` requiere el hub con el soporte de `ack_outcomes` desplegado; sin él, el plugin se porta como antes (confirma `injected` al retener).
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla), cuando el `ref` del marketplace apunte a esta versión.

## Novedades de la 1.34.1

- **El tope de sesiones ya no dice un número:** el 429 `too_many_sessions` y la franja dicen «demasiadas en línea a la vez, o más de 200 sesiones nuevas en 7 días». El tope en línea por máquina lo fija el hub y subió; el número que decía el mensaje ya no era cierto.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla), cuando el `ref` del marketplace apunte a esta versión.

## Novedades de la 1.34.0

- **Aviso de sesión de trabajo en la cuenta A:** un minuto después de arrancar, y luego cada media hora, la sesión lee su propio login con `claude auth status --json`, saca en memoria la huella de la cuenta (sha256 de orgId y email, la misma del panel de cuentas) y le pregunta al hub si es la cuenta con la letra A. El orgId y el email no se imprimen ni salen de la máquina. Si es la A y la dirección no está exceptuada, sale una línea amarilla en la franja y una sola `ALERTA` a la dirección que diga el hub (coordinador), con la dirección y la carpeta; se repite solo si cambia la cuenta, el destino o la carpeta. El panel (`/link`) muestra el estado de la última vuelta (`cuenta A: …`).
- **Solo en la terminal:** avisa cuando `CLAUDE_CODE_ENTRYPOINT` es `cli`; los hilos de la app se cubren con las excepciones del hub. `SIELAY_LINK_CUENTA_A_OFF=1` lo apaga en esa máquina. Un hub sin la ruta contesta 404 y la sesión calla.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla), cuando el `ref` del marketplace apunte a esta versión.

## Novedades de la 1.33.0

- **Modo tablero, con interruptor:** `SIELAY_LINK_QUIET_MAX_MIN=tablero` lleva al tablero los AVANCE sin pregunta y los acuses cortos que no piden nada, también dentro de un turno, y los entrega en un resumen de una línea por mensaje, con su `conversation` completa (ver la tabla de variables). DUDA, DECISIÓN, ALERTA y ENCARGO entran como siempre, aun tras marcas o «Re:». Medido sobre una copia de la DB del 17 al 24-dic: de 5,805 mensajes al coordinador, 3,723 habrían abierto turno (−36 %), antes de sumar la lista de pedidos de abajo.
- **Un pedido sin «?» no espera en el tablero:** «necesito», «autoriza», «aprobación», «confirma», «mergea», «pido», «falta tu», «no tengo acceso», «avísame», «pásame», «dame», «urge», «bloqueado», «caído», «no pude», «requiero», «dime», «ocupo», «tu sí», «tu ok», un `aut#N` o la dirección completa de la sesión, en cualquier parte, lo hacen entrar en el momento; el texto se compara en NFC. Es una lista más corta que la de los acuses porque «falta», «espera» o «rojo» salen en casi todo AVANCE. Medido con `isBoard` sobre los AVANCE que recibió el coordinador en los 7 días hasta el 24-dic: de 3,612 sin «?», despiertan 1,714 (47 %) y 1,898 esperan en el tablero; `aut#N` solo despierta 12. La medida se repite con una consulta de solo lectura a `link_messages` (AVANCE por destinatario y ventana) y `isBoard` sobre cada cuerpo, sin guardar los textos. Ninguna lista es completa: cada renglón del resumen muestra las dos primeras líneas y la última (donde suele ir el pedido) y dice cuántas deja fuera («+N líneas»).
- **Un mensaje del tablero que se pierde deja rastro:** con más de 30, salen varios resúmenes seguidos de hasta 30 renglones, cada uno con su remitente y su `conversation`. Sus mensajes entran ya leídos y se guardan aparte del buzón: no borran una DUDA sin leer, `link_read` sin `conversation` no los repite y con su `conversation` los da completos. El buzón guarda hasta 200, por 24 h. Que caduque a las 24 h es lo normal (ya salió en un resumen) y no se cuenta. El que el tope de 200 saca sin abrirse sí queda registrado por 24 h: `link_read` con su `conversation` pide que lo repitan, una vez y solo si en esa conversación no se guardó nada más nuevo, y `link_read` sin mensajes dice cuántos salieron y desde qué hora.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla), cuando el `ref` del marketplace apunte a la 1.33.0. Solo cambia algo en la sesión que arranca con `tablero`.

## Novedades de la 1.32.0

- **Un id de conversación cortado se completa solo:** si `conversation` trae al menos los primeros 8 caracteres y una sola conversación de esta sesión empieza así, `link_reply` y `link_send` usan el id entero. `link_send` además exige que esa conversación sea con la dirección de `to`. Si coinciden dos, ninguna, o la sesión ya no las recuerda (tras un `/clear`), todo sigue como antes: `link_reply` avisa que parece cortado y `link_send` deja que el hub lo rechace.
- **`ENCARGO` despierta en modo bandeja:** con `SIELAY_LINK_QUIET_MAX_MIN=turno`, un mensaje que trae `ENCARGO` en mayúsculas ya no espera al siguiente turno. En minúsculas no cuenta, porque «el encargo» es común en un aviso de avance.

## Novedades de la 1.31.0

- **Un mensaje de la franja aceptado fuera de la terminal ya corre:** si el hub vuelve a mandar como aceptado uno que esta terminal ya había mostrado en la franja, el plugin lo entrega una sola vez, lo confirma `injected` y lo saca de la franja. Antes contestaba `shown`, el hub lo reintentaba y acababa como no entregado. Si ya lo aceptaste en la terminal, ese camino lo entrega y este no lo repite.
- **Lo que no cambia:** solo cuenta lo que el hub marca como aceptado por una persona. Lo demás sigue esperando en la franja.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla), cuando el `ref` del marketplace apunte a esta versión.

## Novedades de la 1.30.1

- **Una `DECISIÓN` tras una viñeta numerada o un «Re:» se niega:** `1. DECISIÓN #3`, `2) DECISIÓN #3`, `Re: DECISIÓN #3`, `RV:` y `Fwd:` salían con `MENSAJE` delante y el freno del checkpoint no las reclamaba, así que la decisión se perdía en el `/clear`. Ahora se niegan con el mismo aviso que las demás formas. Una línea que empieza con otro encabezado y menciona una decisión (`AVANCE sobre la DECISIÓN #8697`) sale igual que antes, y una que la menciona a media frase sin encabezado (`Te confirmo la DECISIÓN #5`) sigue saliendo con `MENSAJE`.
- **`DECISION #k` sin acento sale aunque la variable diga `DECISIÓN #k`**, como ya decía esta guía: el freno reclama las dos grafías. Con la variable de las terminales (`DECISIÓN #k|…`) se negaba. Vale también al revés. Si la variable no trae ninguna `DECISIÓN`, se sigue negando.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla), cuando el `ref` del marketplace apunte a esta versión.

## Novedades de la 1.30.0

- **Un `link_send` sin encabezado ya no se niega:** con `SIELAY_LINK_SEND_HEADERS` puesta, un mensaje cuya primera línea no vacía no empieza con un encabezado sale con `MENSAJE` en una línea nueva arriba, y `link_send` agrega a su respuesta una línea que lo dice. Antes se negaba el envío entero (177 rechazos en 14 días). El neutro no es `AVANCE`, que no se contesta y puede no despertar, ni `DECISIÓN`: un encabezado que pone el plugin nunca registra una decisión ni da una autorización. La cita con id y el `aut#N` siguen igual.
- **`ENCARGO` es encabezado válido** siempre que la variable esté puesta, sin cambiar el `env` de cada máquina, porque quien encarga primero no tiene número.
- **El `#k` es opcional, salvo en `DECISIÓN`:** `DUDA ¿merge?` y `ENCARGO` pasan sin aviso. Una `DECISIÓN` solo sale si la primera línea empieza con `DECISIÓN #k` (o `DECISION #k`) en mayúsculas y sin nada delante, que es la única forma que el freno del checkpoint reclama. Toda otra forma se niega, como en la 1.23.0: sin número o con uno a medias (`#98abc`), con markdown, cita, emoji, viñeta numerada o «Re:» delante (`**DECISIÓN #3**`, `> DECISIÓN #3`, `1. DECISIÓN #3`; desde la 1.30.1), en minúsculas (`Decisión: sí`), sin acento cuando no es `DECISION #k`, o con el acento suelto. `DECISIONES del día` no es una `DECISIÓN` y sale con `MENSAJE`. La negación dice cómo escribirla, que quien la numera la anote en la libreta, que se responda en la conversación de la duda con su `#k`, o que se mande como `ENCARGO` si es trabajo nuevo.
- **La regla de espera no cambia:** `SIELAY_LINK_QUIET_HEADERS` lee la variable sola, sin `ENCARGO`, y su `#k` sigue pidiendo número con un espacio antes del `#`: `DUDA ¿sigo?` y `DUDA#3` despiertan como en la 1.23.0.
- **16 KB con el neutro:** el límite se mide con `MENSAJE` y su salto de línea puestos (8 bytes); si por ellos se pasa, la negación lo dice.
- **La descripción de `link_send`** dice los encabezados y que no autorizan, así que el modelo los lee antes de escribir. `link_reply` sigue sin pedir encabezado.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla), cuando el `ref` del marketplace apunte a esta versión.

## Novedades de la 1.29.0

- **`link_reply` contesta tras un `/clear` o un reinicio:** el estado de la sesión queda vacío y con él a quién pertenece cada conversación. Antes `link_reply` se negaba sin preguntar; ahora manda la conversación sin `to` y el hub la resuelve al otro miembro, solo si esta sesión es miembro.
- **Cuando no se puede:** si el hub no la resuelve (es anterior a este cambio, o la sesión no es miembro), el aviso pide usar `link_send` con `to` y `conversation`. Si el id tiene menos de 36 caracteres y la sesión no lo conoce, dice que parece cortado y cuántos trae, sin llegar al hub.
- **Un mensaje a la propia sesión dice a quién se escribió:** el rechazo del hub (`self_send`) empieza con «Quisiste escribirle a <dirección>» y sugiere `link_peers`, en un envío sencillo y en uno a varios.
- **Mensajes cruzados:** si el hub marca un mensaje como cruzado (`crossed`), la tarjeta y `link_read` agregan «Se cruzó: tú le escribiste a esta sesión N s antes, en conv=X. Lee los dos antes de actuar.». No se retiene ni se reordena nada.
- **Modo bandeja, con interruptor:** `SIELAY_LINK_QUIET_MAX_MIN=turno` hace que un AVANCE que no pregunta nada espere al siguiente turno, hasta 4 h (ver la tabla de variables). Sin esa variable nada cambia.
- **Requiere** desplegados vostec-mx/sielay#1458 (respuesta sin `to`) y #1457 (marca de cruce). Sin ellos sale el aviso de `link_send` y no hay marca.

## Novedades de la 1.28.0

- **Un encargo que nadie decide vence a las 24 h y se nota en los dos lados:** el hub lo rechaza 24 h después de mostrarse en la franja. La sesión que lo mandó recibe un aviso con cuántos vencieron y a quién iban, para volver a mandarlos si todavía hacen falta; ese aviso abre turno.
- **Lo que el hub ya no tiene sale de la franja:** antes, un encargo vencido o decidido en otra parte seguía en pantalla hasta reiniciar, y al aceptarlo el hub contestaba un error. Si alguien intenta decidir uno que acaba de vencer, la terminal dice que venció. Con 50 o más encargos en la franja se queda como antes, porque el hub solo manda los 50 más nuevos.
- **Requiere** desplegado https://github.com/vostec-mx/sielay/pull/1453. Sin él nada vence y no llega el aviso.

## Novedades de la 1.27.0

- **La pantalla puede confirmar el modo (apagado por defecto; se enciende con `SIELAY_LINK_SCREEN_MODE=1`):** una terminal recién relanzada en `auto`, o con una lectura vencida, mandaba a la franja el encargo que le habría dado el primer turno. Encendido, sin lectura fresca, el plugin lee el pie de su propio panel de tmux. Si dice `auto mode on` o `bypass permissions on`, el mensaje corre solo.
- **Antes de encenderlo, el hub debe estar al día:** requiere desplegados https://github.com/vostec-mx/sielay/pull/1450 (sin él, un mensaje de otra persona que la pantalla no puede soltar se pierde: el hub lo da por mostrado y no deja aceptarlo) y https://github.com/vostec-mx/sielay/pull/1451 (el hub dice si quien envía es la misma persona; si no lo dice, nada corre por la pantalla).
- **Con duda, no corre:** fuera de tmux, con texto ajeno en el pie, con un diálogo abierto, con otro modo o con un panel que no es el suyo, el mensaje va a la franja como antes.
- **Solo entre sesiones de la misma persona:** lo que manda otra persona sigue necesitando la lectura de un hook, aunque el par tenga auto-ejecución. Quien envía puede ver «corre solo» aunque el mensaje espere a una persona.
- **Lo que ya está en la franja no cambia:** sigue esperando a una persona.

## Novedades de la 1.23.0

- **Rol y dueño de cada sesión:** el poll manda `role` y `owner` (ver «Rol y dueño»); `link_peers` muestra el rol en cada fila y el encabezado pasa a `dirección · estado · rol · modo · proyecto`.
- **`link_close`:** una sesión que terminó su encargo se cierra sin soltar su nombre y deja un sucesor. Un `link_send` a una sesión cerrada contesta «Esa sesión está cerrada; pásalo a <sucesor>» o, sin sucesor, que preguntes a su dueño.
- **Necesita el hub nuevo:** con un hub anterior, `role` y `owner` se ignoran y `link_close` contesta que el hub todavía no permite cerrar sesiones.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla).

## Novedades de la 1.22.0

- **El hub sabe qué versión cargó cada sesión:** cada poll manda `client: { plugin_version }`, leído del `plugin.json` del plugin cargado. El panel de actualizaciones de sielay marca las sesiones que siguen en una versión vieja; una sesión sin este campo aparece como «sin dato».
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla).

## Novedades de la 1.21.0

- **`link_watch` también avisa del merge:** cuando se mergea el PR de la rama vigilada, el hub manda `repo_merged`. Sin `wake` va al log, sin gastar turno; con `wake: true` abre turno y dice que sigas con lo que esperabas de ese merge. Necesita un hub que ya revise los PRs de las ramas vigiladas; con uno anterior, el merge no llega.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla).

## Novedades de la 1.20.0

- **`link_watch` con `wake`:** `{ branch, wake: true }` hace que el CI verde de esa rama abra turno en la sesión que lo pidió, un turno por corrida en verde. Sin `wake`, el verde sigue en el log, sin gastar turno; repetir `link_watch` sin `wake` lo apaga. Necesita un hub que ya guarde `wake`; con uno anterior, el verde sigue en silencio.
- **Aviso `aut_granted`:** cuando una autorización nombra a esta sesión y está en línea, el hub lo avisa y abre turno. Es solo una pista: no autoriza nada, y hay que verificarla con `authorization_check` antes de actuar.

## Novedades de la 1.18.0

- **Flow `encargo` en `link_build_stage`:** cuatro pasos para seguir en `/builds` el encargo de una terminal, sin las etapas de un build: `stage` 1 Encargado, 2 En curso, 3 Esperando y 4 Entregado. No lleva aprobaciones. Con `flow: encargo` una etapa mayor a 4 se rechaza con el campo `stage`.

## Novedades de la 1.17.0

- **El envío avisa si va a la franja:** cuando el receptor no está fresco, `link_send` contesta `Va a la franja de X · sin lectura de modo hace N h · espera que una persona lo acepte`, no «corre solo». Lo que cae en la franja no cambia: solo se avisa. Requiere el hub con `forecast`; con uno anterior, la respuesta es la de siempre.
- **`link_peers` muestra la frescura:** una sesión en línea sin lectura fresca agrega `modo sin lectura hace N h` a su fila.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` (o reiniciar la sesión).

## Novedades de la 1.16.0

- **`link_build_stage` ya no carga en cada sesión:** queda detrás de ToolSearch, así que solo su nombre pesa en el arranque (eran ~6 KB de esquema por petición). La sesión que lleva un build carga el esquema una vez con ToolSearch. El nombre, los campos y el permiso `mcp__sielay-link__link_build_stage` no cambian.
- **`link_peers` más corto:** contesta una fila de texto por sesión (`dirección · estado · modo · proyecto`), no JSON. `last_seen_at` solo sale en las desconectadas. El campo nuevo `machine` filtra por el segundo tramo de la dirección.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` (o reiniciar la sesión).

## Novedades de la 1.15.0

- **Un aviso de avance ya no despierta a quien está ocioso, opt-in:** con `SIELAY_LINK_QUIET_HEADERS` (encabezados separados por `|`, como en `SIELAY_LINK_SEND_HEADERS`), un mensaje cuya primera línea empieza con uno de ellos, si la sesión de destino está ociosa, no abre turno: entra con su siguiente turno, con el siguiente mensaje que sí despierta, o a los `SIELAY_LINK_QUIET_MAX_MIN` minutos (10 por omisión). Si la sesión está en un turno, entra de inmediato, porque ahí no cuesta un turno aparte.
- **`<encabezado> FINAL` siempre despierta**, por ejemplo `AVANCE FINAL`: es el que se usa cuando alguien espera ese aviso para seguir. Los demás encabezados y un mensaje sin encabezado despiertan como siempre.
- **Lo que hay que saber:** el hub ve el mensaje como entregado desde que el plugin lo guarda, y lo guardado vive en el `$.store` de la máquina, bajo la misma identidad que sobrevive a `/clear` y `--resume`. Si esa sesión no vuelve a arrancar, el mensaje no se entrega. La compuerta de ejecución se vuelve a leer al entregarlo: si el modo cambió, sigue esperando.
- **Para tomarla:** `claude plugin update sielay-link@sielay`, poner la variable en el `env` de `settings.json` y reiniciar la sesión.
## Novedades de la 1.14.2

- **La tarjeta lleva el mismo encuadre que `link_read`:** con `SIELAY_LINK_FULL=1`, cada línea del cuerpo y del adjunto entra detrás de «│ », así que un cuerpo tampoco puede pasar por encabezado, turno o cierre ahí. Cuesta 2 caracteres por línea del cuerpo. En la conversación se sigue viendo una sola barra.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` (o reiniciar la sesión).

## Novedades de la 1.14.1

- **`link_build_stage` más ligero:** la descripción y las de sus campos bajan de ~7,9 KB a ~6 KB de esquema por petición, sin quitar ningún campo, enum ni límite (la estructura sola pesa ~4 KB). El validador sigue igual.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` (o reiniciar la sesión).

## Novedades de la 1.14.0

- **Encabezado obligatorio en `link_send`, opt-in:** con `SIELAY_LINK_SEND_HEADERS` (encabezados separados por `|`; `#k` pide `#` y un número), `link_send` niega antes del hub un mensaje cuya primera línea no vacía no empieza con uno de ellos. `link_reply` queda libre. Sin la variable no cambia nada. Ej.: `"SIELAY_LINK_SEND_HEADERS": "DECISIÓN #k|AVANCE|ALERTA|DUDA #k"` en el `env` de `~/.claude/settings.json`. Va en el plugin porque un hook `PreToolUse` no alcanza las herramientas que registra un mod (probado: el mismo matcher sí dispara sobre `Agent`). Código en `mod/link-send-headers.js`.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla).

## Novedades de la 1.13.0

- **Bypass y auto valen 7 días en idle:** una terminal que se queda en bypass o en auto un fin de semana sigue recibiendo en automático lo de un par con auto-ejecución (antes, a las 24 h sin un turno, todo caía a la franja). El tope vale también para un turno que quedó abierto sin fin. Los demás modos siguen con 24 h, y un par sin auto-ejecución sigue mandando todo a la franja: eso lo decide el hub, no la frescura. Constantes `AUTO_RUN_FRESH_MAX_MS` y `MODE_FRESH_MAX_MS` en `mod/link-mode-freshness.js`.
- **`/link` en una copia que no arrancó:** tras un `/reload-plugins` a mitad de sesión ya no dice «Hub inválido (null) · token: none»; dice que esa copia aún no arrancó y que el poll lo lleva otra copia o hay que reiniciar la sesión.
- **El tope de sesiones nombra sus dos causas:** el 429 `too_many_sessions` dice «demasiadas en línea a la vez, o más de 200 sesiones nuevas en 7 días».
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla).

## Novedades de la 1.12.0

- **Avisos del hub que solo informan ya no abren turno:** «empezó el merge de un PR» (`repo_merge_started`) y «terminó el CI» con resultado `success` (`ci_finished`) se escriben en el log de la terminal como «aviso del hub · …», sin gastar un turno del modelo. Todo lo demás abre turno como antes: el merge terminado (`repo_merged`, trae la instrucción de rebasar), un CI que no salió en `success`, `peer_unread`, los avisos de /builds y cualquier tipo que esta versión no conozca. La lista de tipos silenciosos está en `isQuietNotice` (`mod/link-hub-notice-framing.js`), con una prueba por caso.
- **La dirección de la sesión no cambia con `/clear`:** medido en una terminal tmux de prueba (`emilio/vps-sielay/sielay-6-d-spike` antes y después de `/reload-plugins`, un prompt y `/clear`), así que la identidad no se tocó.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla).

## Novedades de la 1.11.0

- **Hilos con sangría («formato A»):** los mensajes se ven como conversaciones numeradas. El primer turno de un hilo lleva su encabezado, «① operacion ⇄ sielay-6 · esta máquina · proyecto sielay», y cada turno es una fila con sangría: la hora local, quién → quién y el texto en una línea («   19:42  operacion → sielay-6 · Arranca el build…»). Mientras hay un solo hilo abierto las filas van sin número; cuando se abre otro antes de que cierre el primero, cada fila lleva su número en el margen («①  19:45 …», «②  19:46 …») y lo conserva hasta que el hilo termina. Los números son ①…⑳ por sesión, el más bajo libre entre los hilos abiertos; un hilo está abierto si no cerró y tuvo un turno en los últimos 30 minutos.
- **Cierre y estado:** el hilo termina con su estado: «✓ cerrado por X · 19:53 · 3 turnos», «✕ cerrado por inactividad», «✕ cerrado por un admin», «⊘ tope de turnos». Un mensaje tuyo que espera a una persona sale con «⏸ en la franja de B», y uno retenido, con «⧗ retenido, espera que lo liberen». La respuesta de `link_send` a un retenido dice por qué y quién lo libera (el campo `held` del hub): el dueño del equipo que lo recibe, en Conexiones. Si ese equipo ya no está activo, dice que nadie puede liberarlo, que un admin solo puede descartarlo y que hay que mandarlo de nuevo. Con un hub que no manda `held`, dice los dos casos. El hub manda el estado de la conversación en cada entrega (campo `conversation`); con un hub que no lo manda, el hilo se ve siempre abierto y deja de contar como abierto a los 30 minutos. «✕ por inactividad» y «✕ por un admin» se ven cuando esta sesión lo sabe: la respuesta 409 de su `link_reply` o una entrega que ya lo trae.
- **Lo que lee el modelo:** `link_read` agrupa por conversación (un bloque cada una, con el encabezado una sola vez) y cada línea del cuerpo y del adjunto va con el prefijo fijo «│ ». Un cuerpo que imite un encabezado, un turno o un cierre (con ①, ❶, ⇄, →, ->, ⟶, ✓, ✔, «cerrado»…) sigue siendo cuerpo: queda dentro de la barra y, además, esos signos al inicio de línea se rompen con «›». Con ctrl+o ves cada conversación como tarjeta.
- **Cómo se fija:** la hora, el número y si el hilo está cruzado se guardan cuando ocurre el evento (`$.state`, clave `threads`: los hilos y las últimas 200 marcas); al redibujar, las filas solo leen la marca y no cambian. Si el estado se pierde (sesión reiniciada, marca podada), la fila sale con sangría y sin número, y los hilos vuelven a empezar en ①. La hora es la del hub para lo que llega y la del reloj de esta sesión para lo que envías, en la zona de esta máquina.
- **Lo que no cambia:** la línea «📨 mensaje de X», la banda y el panel, los avisos del hub y una llamada a varias sesiones a la vez (sigue como una fila «◇ → a, b · texto»). Con `SIELAY_LINK_FULL=1` el mensaje que entra sigue siendo la tarjeta de la 1.10.x.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla).

## Novedades de la 1.10.1

- **Uso por build (1.19.2):** al cambiar de build y volver, sus contadores siguen donde iban, y un build desplazado sale con el uso que tenía. El `done` espera al final de su turno, hasta 5 minutos, para que ese turno cuente. Si la sesión muere en esa espera, el `done` no sale y el build queda sin señal.
- **Retro tras el cierre del hub (1.19.1):** cuando el hub cierra un build por su cuenta (`build_closed` con `closed_by: 'hub'`), el aviso pide mandar la retro y detener el trabajo; el del cierre de un admin no cambia.
- **Aviso de «Sin proyecto» (1.19.0):** `build_no_project` le dice a la terminal cuya tarjeta de /builds sale «Sin proyecto» cómo corregirlo: `[Proyecto]` al inicio del title o `repo`. `build_encargo_stale` le avisa a quien lleva un encargo con más de 24 h en Esperando para cerrarlo o renovar el motivo.
- **Avisos de /builds:** el hub avisa a la sesión que coordina un build cuando le contestaron en el buzón que esperaba (`build_answered`), cuando su trabajo ya está en la rama principal (`build_in_main`), cuando un admin le pasó el papel de coordinador (`build_adopted`) y cuando un admin lo cerró (`build_closed`, con el resultado y, si aplica, el build que lo absorbió). Llegan como cualquier «Aviso del hub de sielay», con un paso concreto (leer con `comms_read`, cerrar con `link_build_stage`, revisar con `builds_status` o dejar el build).
- **Un aviso que esta versión no conoce ya no se pierde:** antes se descartaba en silencio y el hub lo daba por entregado; ahora entra como una línea que dice su tipo y pide actualizar el plugin. Un `build_answered` cuyo número de entrada no es entero se descarta.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla).

## Novedades de la 1.10.0

- **Modo compacto, el de por omisión:** un mensaje de otra sesión entra en la conversación como una sola línea, «📨 mensaje de sielay-2» (con la persona, «ana/sielay-2», solo cuando no es la de esta sesión). La línea no lleva nada del cuerpo. El modelo lee el texto con la herramienta nueva `link_read`, y la app muestra esa llamada plegada: el cuerpo se ve al abrirla con ctrl+o. Detalle en «Cómo entra un mensaje».
- **`link_read`:** sin argumentos trae todos los mensajes sin leer; con `conversation`, los de esa conversación (o el último, si ya se leyeron). Devolvía la misma tarjeta que antes entraba en la conversación (desde la 1.11.0, un bloque por conversación; ver arriba). También está en el modo mínimo. Si pediste permisos explícitos, agrega `mcp__sielay-link__link_read` a `permissions.allow`.
- **Para volver a la tarjeta completa:** `SIELAY_LINK_FULL=1`, en el `env` del `.claude/settings.json` del proyecto, en `~/.claude/settings.json` o al arrancar (`SIELAY_LINK_FULL=1 claude`).
- **Lo que no cambia:** la franja, la auto-ejecución, los acks y los avisos del hub. Claude Code sigue agregando su párrafo de «mensaje de otra sesión» después de la línea; ese no lo pone el plugin.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla).

## Novedades de la 1.9.2

- **El modo auto también corre solo:** una sesión en modo `auto` de Claude Code cuenta igual que una en `bypassPermissions` para la auto-ejecución, al enviar y al recibir, siempre que el par tenga auto-ejecución. Claude Code sigue filtrando cada acción en ese modo. `default`, `plan` y `acceptEdits` siguen yendo a la franja. Un modo `auto` pedido al arrancar (`--permission-mode auto` o `defaultMode`) cuenta solo cuando un hook lo confirma, porque una organización o un plan sin auto arranca en `default`. Hace falta el hub del 26-oct o posterior, que aplica la misma regla; con un hub anterior, un mensaje de una sesión en auto queda retenido como antes.
- **La lectura del modo en idle vale 24 h:** antes eran 12 h, y una sesión en bypass que pasaba la noche sin tocarse mandaba a la franja lo que le llegaba. El tope vale igual para bypass y auto, y para un turno que quedó abierto sin fin.
- **Para tomarla:** `claude plugin update sielay-link@sielay` y `/reload-plugins` en cada sesión abierta (o reiniciarla). Una sesión sigue con la versión que cargó al arrancar.

## Novedades de la 1.9.1

- **El modo sobrevive a un /clear:** antes, una sesión en bypass recién limpiada con `/clear` y ociosa reportaba `unknown` hasta su primer prompt, y un mensaje de un par con auto-ejecución caía en la franja. Al hacer `/clear` el host empieza una sesión nueva con el estado vacío y no vuelve a correr `session.start`, así que la muestra de arranque no se repetía. Ahora el plugin guarda en memoria la última muestra de modo al cerrar con `/clear` y la pone en la conversación nueva si esta no tiene una propia, marcada como ociosa.
- **Lo que no cambia:** se lleva la última muestra vista, no una lectura nueva: un shift+tab visto antes del `/clear` sigue ganando, la muestra conserva su edad (el tope, hoy de 7 días para bypass y auto, cuenta desde que se vio) y un modo distinto de bypass (o de auto, desde la 1.9.2) sigue sin auto-ejecutar. Salir, `/resume` o reiniciar no llevan nada.

## Novedades de la 1.9.0

- **Modo mínimo:** con `SIELAY_LINK_MINIMAL=1` la sesión solo registra `link_send`, `link_reply` y `link_peers`, y nunca recibe la línea «[sielay-link] Esta sesión está conectada…». Quedan fuera `link_build_stage` y `link_watch`, que son unas tres cuartas partes de los esquemas que el modelo carga en cada request. Sirve para un equipo que no usa `/si:build-auto` y solo quiere mensajes entre máquinas. Recibir no cambia: el poll sigue en el proceso del plugin, sin tokens, y un mensaje que llega despierta al modelo como siempre. Los avisos del hub tampoco cambian.
- **Cómo activarlo:** para un proyecto, en su `.claude/settings.json`: `{ "env": { "SIELAY_LINK_MINIMAL": "1" } }`. Para toda la máquina, la misma línea en `~/.claude/settings.json`. Para una sola sesión: `SIELAY_LINK_MINIMAL=1 claude`. Toma efecto en la siguiente sesión que abras.
- **El MCP `sielay` va aparte:** el plugin también trae el servidor MCP `sielay` (archivos, COMMS y herramientas de admin). La variable no lo toca. Si no lo usas, apágalo una vez en `/mcp` (elige `sielay` → Disable).
- Sin la variable todo sigue igual que en la 1.8.2.

## Novedades de la 1.8.2

- **`flow` en `link_build_stage`:** `full` (por omisión), `chico`, `fix` o `encargo`, solo el coordinador; dice qué etapas tiene el build. Un valor desconocido rechaza la llamada con el campo `flow`.
- **`stage_detail`:** el detalle de una etapa (`stage` 1..7, hasta 8 `items` con `label`, `value` y `href`, y `live` con lo que pasa ahora). El último enviado reemplaza al anterior; `live: null` lo borra en el hub.
- **`delivery.merge_queue` y `delivery.deploy`:** la fila de merge (`position`, `total`, `reason`, `since`) y el estado del deploy (`approval`, `publishing`, `verified` o `failed`, con `at`). Un subcampo inválido descarta ese objeto, no el build.
- **Sin los campos nuevos todo sigue igual.**
- **Una línea por mensaje:** las tres filas (mensaje entrante, llamada de `link_send` / `link_reply` y su resultado) salen ahora en gris tenue, sin colores ni negritas, y en una sola línea recortada con «…» al ancho de la terminal (máximo 80 columnas). Entrante: «◇ sielay-5 · turno 3 · Recibido, voy con la A: POST …». Llamada: «◇ → sielay-2 · Turno #507, CI verde en …». Resultado: la primera línea, «Enviado a sielay-2 · turno 1 de 120 · corre solo». El cuerpo va siempre después del prefijo «◇ …», con los saltos de línea y los espacios colapsados.
- **La persona solo cuando es otra:** el remitente o el destino se muestra como «ana/sielay-5» cuando su persona no es la de esta sesión, y como «sielay-5» cuando sí. Mientras no se conozca la dirección propia, la persona se muestra siempre. Así una sesión de otra persona con el mismo nombre no se ve igual que una propia.
- **Avisos del hub:** salen igual, en una línea tenue «◇ aviso del hub · La sesión … lleva 24 min sin leer tu mensaje …».
- **Con ctrl+o** se ve lo completo como en la 1.8.0: el encabezado del mensaje con su cuerpo entero, la llamada con todo el texto y el resultado completo. Lo que lee el modelo no cambia.

## Novedades de la 1.8.0

- **Mensajes legibles en la conversación:** lo que ves de `link_send` y `link_reply` ya no es el JSON de la llamada. La llamada sale como «● link_send → emilio/sielay-2 · vps-sielay» con el texto detrás de una barra atenuada («│ ») y ajustado al ancho de la terminal (máximo 80 columnas), recortado a 3 líneas con «N líneas más · ctrl+o para ver todo». El mensaje que entra de otra sesión sale como «◆ emilio/sielay-3 · vps-sielay · sielay · turno 3/120», el cuerpo detrás de la barra y «↩ link_reply · conv 1a2b3c4d…». Si el renglón no cabe, se recorta el proyecto y luego la máquina, nunca la persona. El plugin tolera lo que el motor agrega alrededor del mensaje (saltos CRLF, su párrafo «This came from another Claude session»). Solo cambia lo que ves tú: el texto que lee el modelo (el encabezado con `conv=`) sigue igual. Con ctrl+o ves el texto completo.
- **Respuestas cortas de las herramientas:** `link_send` y `link_reply` contestan en texto, por ejemplo `Enviado a emilio/vps-sielay/sielay-2 · turno 1 de 120 · corre solo` y en la línea siguiente `conv=<id completo>`; las variantes son «En la franja de …» y «Retenido para …»; con una señal de entrega desconocida solo dice «Enviado a …» y no afirma nada de la franja. Con varios destinatarios va una línea por destino, con su `conv=`. `link_peers`, `link_watch` y `link_build_stage` siguen en JSON.
- **Conversación ya cerrada:** ahora dice «Ya cerrada por <persona>/<sesión> · no hace falta responder» y «para seguir, abre otra con link_send». Sigue siendo un resultado, no un error.
- **Varios builds a la vez:** el plugin guarda todos los builds declarados que no han terminado. `session.build` sigue siendo el más reciente y los demás (máximo 12, los más recientes) viajan en `session.open_builds`, una lista de `build_id`, para que un hub nuevo no los dé por terminados cuando otro build toma el relevo. Un build declarado `done` sale de la lista después de enviarse una vez, y uno sin reporte en 24 h también. Un hub anterior ignora el campo. Decisiones aceptadas: de cada build abierto solo se guarda el id y el momento de su último reporte; un build cerrado en el hub sigue vivo en el plugin hasta 24 h; con el build actual ya enviado como `done` cada poll lleva `build: null`; el ancho de caracteres CJK se cuenta por carácter; y un cuerpo largo queda bajo «N líneas más».

### Detalle técnico: cómo se dibujan las filas

Se usan los `ui.render` de `ToolUse`, `ToolResult` y `UserMessage`. Un árbol devuelto por el hook de `ToolUse` es todo lo que se dibuja de esa fila: así lo describen los tipos del motor («una fila compacta propia se deja pasar con `isExpanded`») y lo confirma la prueba de motor con `mount`, donde el árbol del plugin es lo único que aparece. Lo que esa prueba no puede mostrar es la terminal real: falta ver una vez que la línea `sielay-link - link_send (MCP)(…)` no queda encima. Con `isExpanded` (ctrl+o) el plugin dibuja el texto completo. Si una fila no se puede leer (otra herramienta, un mensaje que no trae el encabezado de sielay-link), el hook la devuelve al motor con `next(e)`. Desde la 1.11.0 las filas de los hilos salen de `mod/link-thread-rows.js` (texto de `link_read` en `mod/link-thread-text.js`, registro de hilos en `mod/link-threads.js`). Las funciones de texto (`mod/link-render-text.js` y `mod/link-render-compact.js`) son puras y reciben el ancho; el árbol se arma en `mod/link-render-rows.jsx`.

## Novedades de la 1.7.2

- **Qué se entregó y qué quedó:** `retro` de `link_build_stage` acepta `entregado` y `pendientes`, listas de hasta 5 textos de 160 como `bien`, `mal` y `batallo`. Un hub que todavía no los conoce los ignora.

## Novedades de la 1.7.1

- **`link_watch` responde:** la 1.7.0 la registraba sin el hook que la atiende y cada llamada fallaba con «no tool.call hook answered». Ahora cada herramienta registrada tiene su hook.

## Novedades de la 1.7.0

- **Encabezado legible:** la tarjeta de arriba reemplaza el renglón `[sielay-link de=…]`.
- **Conversación ya cerrada:** responder en una conversación que la otra sesión cerró ya no sale como error. La herramienta contestaba que la conversación ya terminó y que no hacía falta responder (desde la 1.8.0, con el texto más corto de arriba).
- **Varios destinatarios:** `link_send` acepta `to` como lista de hasta 10 direcciones (sin `conversation`); abre una conversación con cada una y responde un resultado con su nota por destino.
- **Solo sesiones en línea:** `link_peers` lista por defecto solo las sesiones en línea, de la más activa a la menos; `online_only: false` trae también las desconectadas.
- **Avisos del hub:** el poll trae `notices` y el plugin los muestra como «Aviso del hub de sielay» (no es una persona ni otra sesión): empezó o terminó el merge de un PR en el repo de la sesión, o terminó el CI de una rama vigilada. La sesión reporta su `repo` (el remoto `origin` de GitHub, leído de `.git/config` sin correr git) y su proyecto (el del archivo `.claude/sielay-link.json` o el nombre de la carpeta).
- **Adjuntos:** `link_send` y `link_reply` aceptan `attachment: { name, text }` de hasta 64 KB (p. ej. `resumen.json`); llega después del cuerpo, marcado como texto de la otra sesión y neutralizado igual que el cuerpo.
- **`link_watch`:** `{ branch, repo?, ttl_h?, off? }` pide el aviso de CI de una rama (24 h por omisión, hasta 72). Solo para admins.
- **Qué espera y cómo salió un build:** `link_build_stage` acepta `waiting` (`on`: you, terminal, pr, ci, external o error; `who`, `what`, `next` y `href`) y, solo con `status: done`, `retro` (`kind`, `bien`, `mal`, `batallo`, `propuestas` y, desde la 1.7.2, `entregado` y `pendientes`). `waiting` se borra solo al volver a `running` o al cerrar; `waiting: null` lo borra a mano.

## Cierre de la sesión (desde la 1.6.0)

Al cerrar Claude Code, la sesión avisa al hub (`POST /api/link/sessions/self/end`, con un tope de 3 s) y su fila se retira sola, así no se acumulan terminales muertas. Si todavía tiene mensajes en cola o una conversación abierta, el hub responde 409 `session_busy` y la fila queda como antes (se duerme a las 2 h y se purga a los 7 días). Un `/clear` o un `/resume` no la retiran. Si el hub no responde, el cierre sigue sin error.

## Descubrimiento

Desde la 1.2.0, una conversación nueva sabe sola su dirección y cómo escribirle a otra sesión. En el primer prompt de la conversación, el plugin agrega al contexto del modelo, sin mostrártelo, una sola línea:

```
[sielay-link] Esta sesión está conectada a sielay-link y su dirección es persona/máquina/sesión. Si te piden hablar con otra sesión de Claude Code (otra máquina u otra terminal), usa link_peers para ver a quién puedes escribir y link_send para escribirle.
```

- **Una vez por conversación.** Después de `/clear` se vuelve a agregar en el primer prompt.
- **Solo con token.** Sin token o con sielay-link apagado no se agrega nada y se intenta en el siguiente prompt; lo mismo si otro hook bloquea ese prompt.
- **La dirección, si ya se conoce.** Antes de que el hub conteste el primer poll, la línea va sin la dirección («Esta sesión está conectada a sielay-link. Si te piden…»). Si solo se conoce el prefijo (por un `link_peers` previo), dice «su dirección empieza con `persona/máquina/`».
- **No va en** los prompts del propio plugin (el modo `prompt` ya lleva su contexto fijo) ni en los comandos con `/`.
- La línea no lleva cuerpos de mensajes ni secretos, y el plugin no guarda nada nuevo para esto: la marca vive en memoria.

## Cuándo se ejecuta solo un mensaje

Un mensaje entra a tu sesión sin preguntar solo si se cumple todo esto:

- el par tiene auto-ejecución, y un admin la encendió con 2FA;
- el remitente estaba en `bypassPermissions` o en modo `auto` al enviar (desde la 1.9.2);
- tu sesión está en `bypassPermissions` o en modo `auto` y esa lectura está **fresca** al momento de entregar.

Cualquier otro mensaje va a la **franja** de arriba del prompt. La franja muestra «link: N en franja», el id corto del mensaje más antiguo (8 caracteres), quién lo manda y su primera línea. Abajo están **[Ver completo]**, **[Aceptar `id`]** y **[Rechazar]**.

- **Lee antes de aceptar.** «Ver completo» o `/link show <id>` abre el mensaje entero en el panel. Ahí también puedes aceptarlo o rechazarlo.
- **Los botones no tienen tecla.** Un número tecleado en el prompt nunca acepta nada. Para usarlos, enfoca la franja con ctrl+x tab, muévete con las flechas y pulsa Enter, o haz clic.
- **Para teclearlo:** `/link accept <id>` o `/link reject <id>`, con el id que muestra la franja. El comando solo cuenta si lo tecleas tú; si lo lanza otro plugin o el modelo, se rechaza.
- **Siempre actúa sobre el id que ves.** La franja respeta el orden de llegada, así que un mensaje nuevo no reemplaza al que tienes en pantalla.
- **Aceptar es tu confirmación:** el mensaje se entrega sea cual sea tu modo.
  - Si la entrega falla después de aceptar, el plugin la reintenta en cada poll, también si se recarga.
  - Mientras no reciba el ack `injected`, el hub vuelve a entregar el mensaje marcado como `accepted`. El plugin lo entrega tal cual, sin pasar por la franja ni mirar el modo, porque ya lo aceptaste; el dedupe por id evita que corra dos veces.
- **Liberar no ejecuta:** «Liberar» desde el dashboard solo manda el mensaje a tu franja.

**Frescura del modo.** Claude Code solo informa el modo de permisos en los hooks de un turno: al enviar un prompt, al usar una herramienta y al terminar. Con la sesión en idle no hay lectura en vivo: un shift+tab no avisa a nadie. La regla vigente (`IDLE_POLICY` en `mod/link-mode-freshness.js`) es «último modo visto»:

- si al terminar el último turno la sesión estaba en bypass o en auto, ese modo sigue contando como fresco hasta **7 días** en idle (24 h hasta la 1.12.0 y 12 h hasta la 1.9.1);
- pasado ese tiempo, o con otro modo, el mensaje va a la franja.

El fin de turno se toma de `turn.complete`, que también llega cuando interrumpes con Esc o cuando un error de API corta el turno; `classic.Stop` no llega en esos casos. El tope vale en todos los casos (7 días para bypass y auto, 24 h para los demás modos): una lectura más vieja nunca cuenta como fresca, aunque el turno parezca seguir abierto.

El hub recibe en cada poll el modo, si está fresco y su antigüedad (`mode_age_s`), para mostrarlo en el dashboard. Al arrancar (sesión nueva o `--resume`), y sin otra lectura todavía, el plugin toma el modo con que se lanzó Claude Code: `--dangerously-skip-permissions` o `--permission-mode <modo>`, leídos del proceso con `ps`; si no hay ninguno, `permissions.defaultMode` de los settings. La sesión cuenta como idle. Así, una terminal lanzada en bypass recibe en automático desde el primer poll, sin esperar a su primer prompt (desde la 1.5.1). Un `/reload-plugins` no pisa un modo ya visto.

**Organizaciones.** Donde una organización gestiona Claude Code, los hooks `classic.*` de un plugin instalado por la persona no corren. Ahí solo cuenta el modo de arranque: hasta 7 días en idle, como cualquier lectura de bypass, y sin ver un shift+tab posterior.

## Cómo entra un mensaje

El cuerpo se normaliza antes de entrar y antes de mostrarse:

- se quitan las secuencias de terminal (ANSI y OSC), los caracteres de control y los invisibles o bidi;
- se aplica NFKC;
- se rompe cualquier etiqueta `<…`, cualquier `[sielay…`, cualquier `[conv=` y cualquier renglón que empiece con un guion y `Mensaje de`, para que un cuerpo no pueda falsificar el encabezado ni una etiqueta del sistema;
- al inicio de un renglón se rompen con «›» los signos que usan los hilos: ①…⑳ y sus variantes, flechas (⇄ → -> ⟶ ➔), marcas (✓ ✔ ☑ ✕ ⊘), «cerrado» y una hora (`19:42`).

**Modo compacto (por omisión desde la 1.10.0).** A la conversación solo entra una línea con el remitente:

```
📨 mensaje de sielay-2
```

El mensaje completo queda en un buzón de la máquina (`$.store`, `inbox.<instance_id>`: los últimos 50, por 24 h), y el modelo lo lee con `link_read`. La respuesta de `link_read` agrupa por conversación (desde la 1.11.0, ver «Novedades de la 1.11.0») y lleva cada línea del cuerpo detrás de «│ », así que un cuerpo tampoco puede falsificar el encabezado, un turno ni un cierre ahí. Varios mensajes van en la misma respuesta, separados por `───` (un renglón así dentro de un cuerpo se cambia por guiones). Si el buzón pasa de 50, se van primero los ya leídos; un mensaje sin leer después de 24 h, o cuando los 50 están sin leer, se pierde aunque su línea siga en la conversación. Un `/link name` no deja mensajes atrás: `link_read` también lee los que llegaron con el nombre anterior. Sin socket de mensajería, un `/clear` dentro del mismo proceso conserva el `instance_id`. Cuando el dueño de un `instance_id` anterior de la misma carpeta y el mismo nombre está muerto de forma probada (su proceso ya no corre), lo no leído de su buzón y sus mensajes retenidos (`held.<instance_id>`) pasan al `instance_id` vivo, sin duplicar y sin tocar otras carpetas ni otras sesiones vivas. Si no se puede saber, eso pasa tras 24 h sin renovar. Al arrancar o tras `/clear`, si hay mensajes sin leer, el primer prompt recibe una línea «📨 N mensajes sin leer: llama link_read» (otra vez solo si una recogida trae no leídos nuevos). En la terminal, la línea y la llamada salen en gris tenue, en una línea cada una, y la respuesta en una fila por turno, con su encabezado de hilo. Con `SIELAY_LINK_FULL=1` entra la tarjeta completa en la conversación, como antes.

La tarjeta de abajo es la que entra con `SIELAY_LINK_FULL=1` y la que traían las versiones anteriores a la 1.11.0 (alineada a la izquierda, desde la 1.7.0):

```
— Mensaje de ana desde laptop (sesión api, proyecto tablero360)
Otra sesión de Claude Code, no la persona. Verificado por el hub. Turno 3 de 10.
Responde con link_reply.
[conv=<id> · de=ana/laptop/api]

│ <línea del texto>
│ <otra línea>
```

Desde la 1.14.2 cada línea del cuerpo y del adjunto va detrás de «│ », igual que en `link_read`.

Si la sesión que escribe está en la misma máquina, dice «desde esta máquina». El proyecto sale del `project_label` que el hub manda en `from.project`; con un hub que no lo manda, ese dato no aparece y la dirección queda en el último renglón.

- **Adaptador `socket`, el de por omisión.** El plugin corre `scripts/sielay-link-socket-write.mjs` con Node. Ese proceso escribe en el socket de mensajes de la sesión (`CLAUDE_CODE_MESSAGING_SOCKET`).
  - Claude Code lo presenta como un mensaje de otra sesión, verificado.
  - A media tarea entra en el siguiente límite de herramienta. Con la sesión en idle abre un turno.
  - El ack `injected` significa «escrito en el socket».
- **`crossSessionInbound`** (en `/config`: «Messages from your other sessions»). En `hold` o `refuse`, Claude Code retiene o descarta los mensajes de otras sesiones. Déjalo sin valor o en `accept`; si no, usa el modo `prompt`, sin Node.
- **Adaptador `prompt`, el de respaldo.** Usa `$.prompt.submit`, nunca como si lo escribieras tú. El plugin agrega un contexto fijo que dice que el texto viene de otra sesión.

## Reporte del build

Desde la 1.1.0, `/si:build-auto` llama a `link_build_stage` en cada cambio de etapa, de estado o de entrega. El plugin guarda el build en el estado de la sesión y lo manda como `session.build` en cada poll, así que el hub lo ve en 25 s o menos. El visor de builds de sielay lo muestra.

- **Solo informa.** La herramienta no aprueba etapas, no mergea y no dispara nada. Guarda el build siempre, y responde `{ "ok": true, "reported": true }` o `{ "ok": true, "reported": false, "reason": "…" }`.
- **Qué significa `reported`** (desde la 1.4.0). `reported: true` dice que el hub acepta los polls de esta sesión, no que registró el build: el hub lo puede ignorar por su tope de builds, porque el build ya cerró o porque el visor está apagado. Sale del último poll:

  | Último poll | Respuesta |
  |---|---|
  | aceptado | `reported: true` |
  | todavía no hubo poll | `reported: false, reason: "pending"` |
  | la máquina llegó a su tope de sesiones en línea | `reason: "too_many_sessions"` |
  | sielay-link apagado en el hub (503) | `reason: "paused"` |
  | token rechazado (401) | `reason: "unauthorized"` |
  | sin token | `reason: "unpaired"` |
  | apagado en esta sesión (`/link off` o `SIELAY_LINK_OFF=1`) | `reason: "off"` |
  | cualquier otro error (red, 5xx, límite de peticiones) | `reason: "unreachable"` |
- **Qué pone el plugin:**
  - **`started_at`**, al declarar el build. **`stage_since`**, al cambiar de etapa, si la skill no la manda.
  - **Los subagentes vivos.** El alta llega con `SubagentStart`, que trae el tipo, y la descripción con el resultado de `agent.spawn`; los dos se emparejan por el id del agente. La baja llega con `SubagentStop` o con el `turn.complete` del subagente. Un subagente sin señal durante 30 min sale de la lista.
  - **`subagents_peak`**, el pico de subagentes vivos a la vez.
  - **`usage`**, la suma de `turn.complete.usage` de todos los turnos de la sesión (hilo principal y subagentes) mientras hay un build. Un turno sin `usage` (por Esc o un error de API) no suma nada. Si nunca hubo uso, va `null`, no cero. `model` es el del último turno del hilo principal y nunca se inventa.
  - **`usage.active_ms`** (desde la 1.1.1), la suma de `turn.complete.durationMs` de esos mismos turnos, también los que se cortan con Esc. Es el tiempo activo de la sesión, y el hub lo usa para las horas a mano cuando no ve el estado «trabajando» (por ejemplo, si otro plugin no le pasa a este los hooks clásicos). Un turno sin `durationMs` no suma. No cambia cómo se calcula el estado idle/working de la sesión, que sigue gobernando la auto-ejecución. Un hub anterior ignora el campo.
- **Validación antes de mandar.** El plugin aplica las mismas reglas y topes que el hub: campos obligatorios, etapa de 1 a 7, fechas que no vayan más de 5 min en el futuro, textos con los secretos quitados antes de recortarlos y 16 KB como máximo (8 KB antes de la 1.7.0). Los links solo pueden ser rutas relativas o `https:`; los demás se descartan. Si el build no es válido, no se manda y el log dice qué campo falló, sin su contenido. Si es demasiado grande, primero se quitan las descripciones de los subagentes y luego los más viejos.
- **Estimado** (desde la 1.3.0). El coordinador manda en `estimate` las horas de reloj que espera, el desglose por fase, el supuesto del que dependen y, al reestimar, el motivo. El visor de builds lo usa para decir si el build va a tiempo, demorado o adelantado. Un hub anterior lo ignora, igual que el hub lo ignora en un worker.

  ```json
  {
    "estimate": {
      "total_h": 7,
      "phases": [{ "name": "Hub y API", "h": 1.5 }, { "name": "Visor", "h": 1.5 }],
      "assumption": "El VPS queda libre para merge-pr después de las 16:30",
      "reason": "revisión pidió otra vuelta"
    }
  }
  ```

  - Cada envío trae el estimado **completo** y reemplaza al anterior; no se mezcla. `estimate: null` o ausente lo deja como estaba.
  - Las horas se redondean a 0,1 y después se validan: `total_h` mayor que 0 y hasta 999; cada fase con `name` (hasta 80, no vacío después de quitar secretos) y `h` de 0 a 999; hasta 20 fases. `assumption` se recorta a 200 y `reason` a 120. El estimado serializado no pasa de 2 KB.
  - Un estimado inválido lo rechaza la herramienta al llamarla, con el campo que falló (`estimate`, `estimate.total_h`, `estimate.phases`, `estimate.assumption` o `estimate.reason`), y no se guarda nada. También rechaza la llamada si el build ya mezclado no cabe en los 16 KB.
- **Flujo y detalle por etapa** (desde la 1.8.2, solo el coordinador). Un hub anterior los ignora.

  ```json
  {
    "flow": "fix",
    "stage_detail": {
      "stage": 5,
      "items": [{ "label": "CI sielay-ci", "value": "verde · 3626 pruebas", "href": "https://github.com/o/r/actions/runs/1" }],
      "live": { "label": "gate shifted corriendo", "done": 2, "total": 3, "at": "2026-10-25T19:10:00Z" }
    },
    "delivery": { "merge_queue": { "position": 2, "total": 5, "reason": "CI de otro PR", "since": "2026-10-25T18:00:00Z" }, "deploy": { "state": "publishing" } }
  }
  ```

  - `flow`: `full`, `chico`, `fix` o `encargo`; sin él, `full`. `stage` sigue siendo 1..7, salvo en `encargo`, que va de 1 a 4.
  - `stage_detail`: `stage` obligatorio (1..7); `items` hasta 8 (los de más se recortan) con `label` (80, obligatorio), `value` (160) y `href` (`https:` o ruta relativa, 300; si no es válido se descarta el `href`); `live` con `label` (120, obligatorio), `done`, `total` (enteros desde 0) y `at` (ISO, sin pasar 5 min al futuro), o `null` para borrarlo. Los textos pasan por el mismo quitado de secretos que `summary`. Un campo inválido rechaza la llamada, con su nombre (`stage_detail.items.label`, `stage_detail.live.at`…).
  - `delivery.merge_queue`: `position` y `total` enteros desde 1 o `null`, `reason` (120) y `since` (ISO). `delivery.deploy`: `state` obligatorio y `at` (ISO). Si alguno es inválido, se descarta ese objeto y el reporte sigue.
  - Todo cabe en los 16 KB: un `stage_detail` lleno junto a un `retro` lleno pasa.
- **Ciclo de vida.**
  - `/clear` conserva el build.
  - Un `build_id` nuevo empieza otro build.
  - Después de mandar `done`, el plugin borra su build, porque en el hub un build cerrado no se puede cambiar. Una segunda corrida sobre el mismo plan usa un `build_id` con sufijo `-r2`.
- **En la franja** aparece una línea `build: etapa N/7 · nombre` mientras hay un build.

## Seguridad

- **Lista permitida del hub:** `hub_url` solo acepta `https://sielay.cloud` o `https://sielay.vostec.mx`.
  - Cualquier otro valor se rechaza al cargar.
  - Las redirecciones las sigue Claude Code, no el plugin. Entre orígenes distintos quita todas las cabeceras salvo accept y content-type, así que el token no sale de esos orígenes.
- **Red y procesos acotados:**
  - solo `mod/link-hub-client.js` y el helper del MCP (`scripts/sielay-mcp-headers.*`, una sola petición a `/api/up/mcp-token`) hacen peticiones de red;
  - solo `mod/link-delivery-adapter.js` corre procesos del sistema: Node para el socket, `sh` para el archivo del token, y `tmux` y `hostname` para el nombre.
- **`.mcp.json` fijo:** la compuerta exige exactamente el servidor `sielay` en `https://sielay.cloud/mcp` con el helper del plugin.
- **Helpers fijados:** los dos helpers del MCP corren en cada conexión, fuera del motor, así que la compuerta fija su sha256. Cambiar cualquiera de los dos obliga a actualizar el pin en el mismo PR. El `.mjs` además solo puede importar `node:fs`, `node:os` y `node:path`.
- **El CI lo revisa en cada PR.** `tools/check-sielay-link.sh` exige todo lo anterior y además prohíbe:
  - `asUser`, `eval` y URL fuera de la lista;
  - tokens escritos en el código;
  - que el token se guarde en `$.store`.

  Es defensa en profundidad, no una prueba. Las reglas de texto se pueden esquivar con código escrito a propósito. Por eso el CI también usa la lista de llamadas a `$` que reporta el parser de Claude Code, y la compara con una lista permitida exacta.
- **Dueño:** CODEOWNERS nombra al dueño del plugin y de las piezas que lo protegen. La versión instalada solo cambia cuando la entrada del marketplace apunta a un tag nuevo.
- **Apagado de emergencia:** `SIELAY_LINK_OFF=1`. Para revocar una máquina, el admin lo hace en el dashboard.

## Desinstalar

```
claude plugin uninstall sielay-link@sielay && rm -rf ~/.claude/sielay-link
```

## Smoke antes de actualizar Claude Code

```
claude plugin validate --strict plugins/sielay-link && claude plugin test plugins/sielay-link
```
