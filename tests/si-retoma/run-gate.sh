#!/usr/bin/env bash
# Pruebas negativas del gate de si-retoma: siembra una violación por caso en una copia
# temporal del plugin y exige que el gate falle. También exige que el plugin real pase.
#   uso: bash tests/si-retoma/run-gate.sh
set -u
RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
fallos=0; casos=0
P="$TMP/p"; S="$P/scripts"

copia() { rm -rf "$P"; cp -r "$RAIZ/plugins/si-retoma" "$P"; }
espera() { # descripción esperado(0|1)
  local desc="$1" want="$2"; casos=$((casos+1))
  if bash "$RAIZ/tools/check-si-retoma.sh" "$P" >/dev/null 2>&1; then got=0; else got=1; fi
  if [ "$got" = "$want" ]; then echo "ok   $desc"; else echo "FAIL $desc"; fallos=$((fallos+1)); fi
}
mal() { espera "$1" 1; }

copia; espera "el plugin real pasa" 0
copia; echo 'import { spawn } from "node:child_process";' >> "$S/entorno.mjs"; mal "rechaza child_process"
copia; echo 'import https from "node:https";' >> "$S/retoma-lib.mjs"; mal "rechaza node:https"
copia; echo 'const x = await import("node:fs");' >> "$S/user-prompt.mjs"; mal "rechaza un import dinámico"
copia; echo 'fetch("x");' >> "$S/session-start.mjs"; mal "rechaza fetch"
copia; echo 'const e = process.env;' >> "$S/entorno.mjs"; mal "rechaza leer el entorno"
copia; echo 'fs.appendFileSync("x", "y");' >> "$S/retoma-lib.mjs"; mal "rechaza una escritura más"
copia; echo 'io.writeFileSync("x", "y");' >> "$S/user-prompt.mjs"; mal "rechaza escribir fuera de retoma-lib"
copia; echo 'x' > "$S/extra.mjs"; mal "rechaza un archivo que no está en la lista"
copia; ln -s retoma-lib.mjs "$S/enlace.mjs"; mal "rechaza un symlink"
copia; sed -i 's/startup|clear/startup|clear|resume/' "$P/hooks/hooks.json"; mal "rechaza otro matcher de SessionStart"
copia; sed -i 's/"si@sielay"/"si@otro"/' "$P/.claude-plugin/plugin.json"; mal "rechaza otra dependencia"
copia; echo '// ruta /home/alguien/x' >> "$S/entorno.mjs"; mal "rechaza una ruta personal"
# Variantes que una lectura por regex de una sola forma dejaba pasar.
copia; echo "export { createConnection } from 'net';" >> "$S/entorno.mjs"; mal "rechaza export … from 'net'"
copia; echo "import 'net';" >> "$S/entorno.mjs"; mal "rechaza un import sin nombres"
copia; echo "/* nota */ import net from 'net';" >> "$S/retoma-lib.mjs"; mal "rechaza un import tras un comentario"
copia; echo "const u = 'https://x'; fetch(u);" >> "$S/session-start.mjs"; mal "rechaza fetch tras una URL en la línea"
copia; echo 'const { env } = process;' >> "$S/entorno.mjs"; mal "rechaza desestructurar process"
copia; echo "const e = process['env'];" >> "$S/entorno.mjs"; mal "rechaza process con corchetes"
copia; echo "const m = process.getBuiltinModule('node:net');" >> "$S/entorno.mjs"; mal "rechaza process.getBuiltinModule"
copia; echo 'const w = fs.writeFileSync; w("x", "y");' >> "$S/retoma-lib.mjs"; mal "rechaza writeFileSync con alias"
copia; echo 'const { writeFileSync: w } = fs;' >> "$S/user-prompt.mjs"; mal "rechaza writeFileSync desestructurado"
copia; echo "const s = fs.readFileSync('/proc/1/stat', 'utf8');" >> "$S/retoma-lib.mjs"; mal "rechaza leer /proc"
copia; sed -i 's/exec node/node/' "$P/hooks/hooks.json"; mal "rechaza un hook sin exec"

echo "casos: $casos, fallos: $fallos"
[ "$fallos" -eq 0 ]
