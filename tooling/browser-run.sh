#!/bin/bash
# Usage: browser-run.sh [--e2e] [--out <base>] [test args...]   |   browser-run.sh --status
# Builds, then runs the vitest browser tests, or with --e2e the Playwright tests; both take the GPU lock in their setup
# (source/test/browser/gpu-lock.setup.mjs). Sessions share one tree, so build + run are serialized: one run's build
# never replaces dist/ under another's, and e2e's fixed preview port never collides.
# Waiters take turns first come, first served (one ticket each in $queue); a bare polling race let one run wait 27 min.
# A run is stopped after 15 minutes (FX_BROWSER_RUN_LIMIT, in seconds).
# A lock or ticket whose process is gone is cleared. With --out, output goes to <base>.build.log, <base>.log and
# <base>.json and only the summary prints.
lock=${FX_BROWSER_RUN_LOCK:-/tmp/fx-browser-run.lock.d}
queue=${FX_BROWSER_RUN_QUEUE:-/tmp/fx-browser-run.queue}

status() {
  if [ -d "$lock" ]; then
    echo "held by pid $(cat "$lock/pid" 2>/dev/null) since $(cat "$lock/since" 2>/dev/null || echo '?'): $(cat "$lock/run" 2>/dev/null || echo '?')"
  else
    echo "free"
  fi
  ls "$queue" 2>/dev/null | sort | while read -r t; do echo "  queued $t: $(cat "$queue/$t" 2>/dev/null)"; done
}
[ "$1" = --status ] && { status; exit 0; }

e2e=
out=
while :; do
  case "$1" in
    --e2e) e2e=1; shift ;;
    --out)
      [ -n "$2" ] || { echo "--out needs a path base"; exit 2; }
      mkdir -p "$(dirname "$2")"
      out=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")  # absolute: vitest resolves its json path from source/
      shift 2 ;;
    *) break ;;
  esac
done
repo=$(cd "$(dirname "$0")/.." && pwd); cd "$repo" || exit 2

agents=$(command -v agents || true)
if [ -z "$agents" ] && [ -x "$HOME/.agents/commands/agents" ]; then
  agents="$HOME/.agents/commands/agents"
fi
if [ -z "$agents" ]; then
  echo "agents is required to place browser artifacts in scratch. Add it to PATH or install it at ~/.agents/commands/agents." >&2
  exit 2
fi

branch=$(git symbolic-ref --quiet --short HEAD 2>/dev/null || true)
if [[ "$branch" == cr/* ]]; then
  scratch_root=$("$agents" scratch dir --for "${branch#cr/}") || {
    echo "Could not resolve scratch for $branch with agents. Browser run was not started." >&2
    exit 2
  }
else
  scratch_root=$("$agents" scratch dir --shared test-results) || {
    echo "Could not resolve shared test-results scratch with agents. Browser run was not started." >&2
    exit 2
  }
fi
if [ -z "$scratch_root" ] || [ ! -d "$scratch_root" ]; then
  echo "agents returned an invalid browser artifact directory: $scratch_root" >&2
  exit 2
fi
artifacts_dir=$(mktemp -d "$scratch_root/browser-run.XXXXXX") || {
  echo "Could not create a unique browser artifact directory under $scratch_root." >&2
  exit 2
}
export FX_BROWSER_ARTIFACTS_DIR="$artifacts_dir"
echo "browser artifacts: $FX_BROWSER_ARTIFACTS_DIR"

run="${e2e:+e2e }${out:-terminal} $*"

# Sandboxed runners can get EPERM for a live process owned by another session.
pid_missing() {
  local error
  error=$(LC_ALL=C kill -0 "$1" 2>&1) && return 1
  [[ "$error" == *"No such process"* ]]
}

mkdir -p "$queue"
ticket=$(date +%s)-$$  # sorts by arrival; the pid lets others clear it
echo "$run" > "$queue/$ticket"; trap 'rm -f "$queue/$ticket"' EXIT
waited=0
while :; do
  for t in "$queue"/*; do
    if pid_missing "${t##*-}"; then rm -f "$t"; fi
  done
  if [ "$(ls "$queue" | sort | head -1)" = "$ticket" ] && mkdir "$lock" 2>/dev/null; then break; fi
  holder=$(cat "$lock/pid" 2>/dev/null)
  if [ -n "$holder" ] && pid_missing "$holder"; then rm -rf "$lock"; continue; fi
  if [ $((waited % 60)) -eq 0 ]; then
    echo "waiting ${waited}s, queue position $(ls "$queue" | sort | grep -n "^$ticket\$" | cut -d: -f1); lock $(status | head -1)"
  fi
  sleep 5; waited=$((waited + 5))
done
echo $$ > "$lock/pid"; date +%H:%M:%S > "$lock/since"; echo "$run" > "$lock/run"
rm -f "$queue/$ticket"; trap 'rm -rf "$lock"' EXIT
[ $waited -gt 0 ] && echo "got the lock after ${waited}s"

# A hung run would hold the lock for good, so one still going after the limit is stopped with everything it started.
limit=${FX_BROWSER_RUN_LIMIT:-900}
limited() {
  local run guard code
  set -m; "$@" & run=$!
  (sleep "$limit"; echo "stopped after ${limit}s, the limit of one run" >&2; kill -TERM -- -"$run"; sleep 10; kill -KILL -- -"$run") 2>&1 &
  guard=$!; set +m
  trap 'kill -TERM -- -'"$run"' -'"$guard"' 2>/dev/null; rm -rf "$lock"' EXIT
  wait "$run"; code=$?
  kill -TERM -- -"$guard" 2>/dev/null
  trap 'rm -rf "$lock"' EXIT
  return "$code"
}

tests() {
  if [ -n "$e2e" ]; then limited pnpm exec vp exec playwright test "$@"; else limited pnpm exec vp test run --project 'browser*' "$@"; fi
}
if [ -z "$out" ]; then
  pnpm exec vp build && tests "$@"
  exit $?
fi
NO_COLOR=1 pnpm exec vp build > "$out.build.log" 2>&1 || { echo "build failed, see $out.build.log"; exit 1; }
if [ -n "$e2e" ]; then
  PLAYWRIGHT_JSON_OUTPUT_NAME="$out.json" NO_COLOR=1 tests "$@" --reporter=list,json > "$out.log" 2>&1
else
  NO_COLOR=1 tests "$@" --reporter=default --reporter=json --outputFile.json="$out.json" > "$out.log" 2>&1
fi
code=$?
echo "exit $code" >> "$out.log"
grep -E "Test Files|Tests  |^ *[0-9]+ (passed|failed|flaky|skipped|did not run)" "$out.log" | sed 's/^ *//'
echo "exit $code"
exit $code
