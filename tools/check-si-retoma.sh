#!/usr/bin/env bash
# Safety gate for the optional `si-retoma` plugin. Runs in CI and before every release.
# Allow-list based like check-si-auto.sh: only the known files, the two hook events,
# Node built-ins that cannot reach the network or spawn processes, no environment or /proc
# reads, and a single write
# (the pointer marked as used, temp file + rename). Anything else fails.
#
#   usage: tools/check-si-retoma.sh [plugin-dir]
set -euo pipefail

fail=0
err() { echo "ERROR: $*" >&2; fail=1; }

root="${1:-plugins/si-retoma}"
[ -d "$root" ] || { echo "ERROR: plugin dir not found: $root" >&2; exit 1; }
root="$(cd "$root" && pwd -P)"
command -v python3 >/dev/null 2>&1 || { echo "ERROR: python3 is required" >&2; exit 1; }

# --- Exact file allow-list; no symlinks.
allowed=".claude-plugin .claude-plugin/plugin.json hooks hooks/hooks.json scripts
scripts/entorno.mjs scripts/retoma-lib.mjs scripts/session-start.mjs scripts/user-prompt.mjs"
while IFS= read -r -d '' p; do
  rel="${p#"$root"/}"
  [ -L "$p" ] && err "symlink not allowed: $rel"
  grep -qxF "$rel" <<<"$(tr ' ' '\n' <<<"$allowed")" || err "$rel is not allowed in si-retoma"
done < <(find "$root" -mindepth 1 -print0)

# --- Manifests and scripts, checked in one python pass.
if out=$(python3 - "$root" <<'PY'
import json, re, sys
root, out = sys.argv[1], []
try:
    pj = json.load(open(f"{root}/.claude-plugin/plugin.json", encoding="utf-8"))
    hj = json.load(open(f"{root}/hooks/hooks.json", encoding="utf-8"))
except Exception as e:
    print(f"invalid manifest JSON ({e})"); sys.exit(1)
extra = set(pj) - {"name", "description", "author", "homepage", "license", "keywords", "repository", "version", "dependencies"}
out += [f"plugin.json: key not allowed: {k}" for k in sorted(extra)]
if pj.get("name") != "si-retoma": out.append('plugin.json: name must be "si-retoma"')
if pj.get("dependencies") != ["si@sielay"]: out.append('plugin.json: dependencies must be exactly ["si@sielay"]')
cmd = lambda s: [{"type": "command", "command": f'exec node "${{CLAUDE_PLUGIN_ROOT}}/scripts/{s}"'}]
want = {"SessionStart": [{"matcher": "startup|clear", "hooks": cmd("session-start.mjs")}],
        "UserPromptSubmit": [{"hooks": cmd("user-prompt.mjs")}]}
if hj != {"hooks": want}: out.append("hooks.json: must be exactly SessionStart (startup|clear) -> session-start.mjs and UserPromptSubmit -> user-prompt.mjs")

ok_imports = {"node:crypto", "node:fs", "node:os", "node:path", "node:url", "./entorno.mjs", "./retoma-lib.mjs"}
# Checked on the whole source, comments included: a comment cannot hide code from the gate.
forbidden = re.compile(r"child_process|worker_threads|\bnode:(?:net|http|https|http2|dns|tls|dgram|vm|cluster|inspector)\b|\brequire\s*\(|\bimport\s*\(|\beval\b|\bFunction\s*\(|\bfetch\b|WebSocket|globalThis|\bReflect\b|getBuiltinModule|/proc\b|\b(?:fs|io)\s*\[|(?<![.\w])(?:spawn|exec|execFile|fork)(?:Sync)?\b")
# `process` only with these members; destructuring, brackets or any other member fail.
process_ok = re.compile(r"\bprocess\.(?:ppid|pid|platform|getuid|argv|stdin|stdout)\b")
# Every write API counted as an identifier (call, alias or destructuring); stdout is the hook output.
writes = re.compile(r"(?<![\w$])(writeFile|appendFile|rename|unlink|rmdir|mkdir|mkdtemp|chmod|chown|lchown|symlink|copyFile|truncate|ftruncate|createWriteStream|utimes|writev|write|open|rm|cp|link|fsync)(Sync)?(?![\w$])")
seen = []
for name in ["entorno.mjs", "retoma-lib.mjs", "session-start.mjs", "user-prompt.mjs"]:
    src = open(f"{root}/scripts/{name}", encoding="utf-8").read()
    for m in re.finditer(r"\b(?:from|import)\s*['\"]([^'\"]+)['\"]", src):
        if m.group(1) not in ok_imports: out.append(f"{name}: import not allowed: {m.group(1)}")
    for i, line in enumerate(src.splitlines(), 1):
        if forbidden.search(line): out.append(f"{name}:{i}: forbidden API: {line.strip()[:120]}")
        if re.search(r"\bprocess\b", process_ok.sub("", line)): out.append(f"{name}:{i}: process member not allowed: {line.strip()[:120]}")
        for w in writes.finditer(line.replace("process.stdout.write(", "")): seen.append((name, w.group(1) + (w.group(2) or "")))
if sorted(seen) != [("retoma-lib.mjs", "renameSync"), ("retoma-lib.mjs", "writeFileSync")]:
    out.append(f"writes must be exactly one writeFileSync and one renameSync in retoma-lib.mjs (found {seen})")
print("\n".join(out)); sys.exit(1 if out else 0)
PY
); then :; else echo "$out" | sed 's/^/ERROR: /' >&2; fail=1; fi

# --- Private data: same patterns as check-plugin.sh.
patterns='gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|npm_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9-]{20,}'
patterns+='|(AKIA|ASIA)[0-9A-Z]{16}|xox[abpr]-[A-Za-z0-9-]{10,}|glpat-[A-Za-z0-9_-]{20,}'
patterns+='|eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----'
patterns+='|192\.168\.[0-9]+\.[0-9]+|10\.[0-9]+\.[0-9]+\.[0-9]+|172\.(1[6-9]|2[0-9]|3[01])\.[0-9]+\.[0-9]+'
patterns+='|[A-Za-z0-9-]+\.(local|lan|ts\.net)([^A-Za-z0-9.-]|$|\.([^A-Za-z0-9]|$))'
patterns+='|/root/|/home/[A-Za-z0-9._-]+|/Users/[A-Za-z0-9._-]+|[A-Za-z]:(\\+|/)Users'
if hits=$(grep -rInE "$patterns" "$root" 2>/dev/null); then
  echo "$hits" >&2; err "possible secret, private address, internal hostname or personal path"
fi

if [ "$fail" -eq 0 ]; then echo "check-si-retoma: OK ($root)"; fi
exit "$fail"
