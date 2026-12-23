#!/usr/bin/env bash
# Pruebas de si-retoma con node --test: HOME temporal, sin Claude y sin red.
#   usage: bash tests/si-retoma/run-unit.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
major="$(node -p 'process.versions.node.split(".")[0]')"
[ "$major" -ge 18 ] || { echo "ERROR: Node 18+ is required (found $(node --version))" >&2; exit 1; }
node --test tests/si-retoma/*.test.mjs
