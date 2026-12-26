#!/bin/bash
# Usage: browser-run.sh [--alone] [--e2e] [--out <base>] [test args...]   |   browser-run.sh --status
# Builds, then runs the vitest browser tests, or with --e2e the Playwright tests. Up to three runs go at once, each in a
# slot with its own GPU lock (source/test/browser/gpu-lock.setup.mjs) and preview port (FX_BROWSER_PORT). Two runs of one
# tree never do, since one's build would replace dist/ under the other.
# With --alone a run takes every slot, for a run that measures time. A Playwright config that does not take its port
# from FX_BROWSER_PORT gets them all too: another run's server could answer on its port.
# Waiters take turns first come, first served (one ticket each in $queue); a bare polling race let one run wait 27 min.
# A run is stopped after 15 minutes (FX_BROWSER_RUN_LIMIT, in seconds), or once it has printed nothing for 3 minutes
# (FX_BROWSER_RUN_SILENCE): a page whose main thread hangs fires no test timeout, so nothing else would end it.
# A lock or ticket whose process is gone is cleared. With --out, output goes to <base>.build.log, <base>.log and
# <base>.json and only the summary prints.
lock=${FX_BROWSER_RUN_LOCK:-/tmp/fx-browser-run.lock.d}
slots=("$lock" "$lock.2" "$lock.3")
queue=${FX_BROWSER_RUN_QUEUE:-/tmp/fx-browser-run.queue}

status() {
  local slot
  for slot in "${slots[@]}"; do
    if [ -d "$slot" ]; then
      echo "held by pid $(cat "$slot/pid" 2>/dev/null) since $(cat "$slot/since" 2>/dev/null || echo '?'): $(cat "$slot/run" 2>/dev/null || echo '?')"
    else
      echo "free"
    fi
  done
  ls "$queue" 2>/dev/null | sort | while read -r t; do echo "  queued $t: $(head -1 "$queue/$t" 2>/dev/null)"; done
}
[ "$1" = --status ] && { status; exit 0; }

e2e=
out=
alone=
while :; do
  case "$1" in
    --e2e) e2e=1; shift ;;
    --alone) alone=1; shift ;;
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

if [ -n "$e2e" ]; then
  config=playwright.config.ts
  for ((k = 1; k <= $#; k++)); do
    case "${!k}" in
      --config=*) config=${!k#*=} ;;
      --config | -c) next=$((k + 1)); config=${!next} ;;
    esac
  done
  grep -qs FX_BROWSER_PORT "$config" || alone=1
fi
run="${alone:+alone }${e2e:+e2e }${out:-terminal} $*"

# Sandboxed runners can get EPERM for a live process owned by another session.
pid_missing() {
  local error
  error=$(LC_ALL=C kill -0 "$1" 2>&1) && return 1
  [[ "$error" == *"No such process"* ]]
}

mine=()
release() { rm -f "$queue/$ticket"; [ ${#mine[@]} -eq 0 ] || rm -rf "${mine[@]}"; }

# Whose turn it is: the first in the queue whose tree has no run going, since such a run would only hold up the others.
next_ticket() {
  local t tree slot
  for t in $(ls "$queue" | sort); do
    tree=$(sed -n 2p "$queue/$t" 2>/dev/null)
    for slot in "${slots[@]}"; do
      [ -n "$tree" ] && [ "$(cat "$slot/tree" 2>/dev/null)" = "$tree" ] && [ "$(cat "$slot/pid" 2>/dev/null)" != "${t##*-}" ] && continue 2
    done
    echo "$t"
    return
  done
}

# Only the next one takes slots, so a run that needs all of them keeps those it has while the rest empty.
take_slots() {
  local slot
  for slot in "${slots[@]}"; do
    if mkdir "$slot" 2>/dev/null; then
      mine+=("$slot")
      echo $$ > "$slot/pid"; echo "$repo" > "$slot/tree"; echo "$run" > "$slot/run"; date +%H:%M:%S > "$slot/since"
    fi
    [ -z "$alone" ] && [ ${#mine[@]} -eq 1 ] && return
  done
  [ ${#mine[@]} -eq ${#slots[@]} ]
}

mkdir -p "$queue"
ticket=$(date +%s)-$$  # sorts by arrival; the pid lets others clear it
printf '%s\n' "$run" "$repo" > "$queue/$ticket"; trap release EXIT
waited=0
while :; do
  for t in "$queue"/*; do
    if pid_missing "${t##*-}"; then rm -f "$t"; fi
  done
  for slot in "${slots[@]}"; do
    holder=$(cat "$slot/pid" 2>/dev/null)
    if [ -n "$holder" ] && pid_missing "$holder"; then rm -rf "$slot"; fi
  done
  if [ "$(next_ticket)" = "$ticket" ] && take_slots; then break; fi
  if [ $((waited % 60)) -eq 0 ]; then
    echo "waiting ${waited}s, queue position $(ls "$queue" | sort | grep -n "^$ticket\$" | cut -d: -f1)"
    status | sed -n "1,${#slots[@]}s/^/  /p"
  fi
  sleep 5; waited=$((waited + 5))
done
for ((k = 0; k < ${#slots[@]}; k++)); do
  if [ "${slots[k]}" = "${mine[0]}" ]; then
    export FX_BROWSER_PORT=$((4173 + k))
    [ $k -eq 0 ] || export FX_GPU_LOCK="${FX_GPU_LOCK:-/tmp/fx-gpu-lock}.$((k + 1))"
  elif [ -z "$alone" ] && [ -d "${slots[k]}" ]; then
    touch "${slots[k]}/shared" "${mine[0]}/shared"
  fi
done
rm -f "$queue/$ticket"
[ $waited -gt 0 ] && echo "got a slot after ${waited}s"

# With every slot held, a busy GPU means a program outside the queue, such as an open NabLab tab. macOS only.
gpu_busy() {
  local use most=0
  for _ in 1 2 3; do
    use=$(ioreg -r -d 1 -w 0 -c IOAccelerator 2>/dev/null | grep -oE '"Device Utilization %"=[0-9]+' | cut -d= -f2 | sort -n | tail -1)
    [ "${use:-0}" -gt "$most" ] && most=$use
    sleep 1
  done
  [ "$most" -le 30 ] || echo "$1 this run something else kept the GPU $most % busy: its times and frame rates mean nothing"
}
[ -z "$alone" ] || gpu_busy before

# A hung run would hold the lock for good, so one past a limit is stopped with everything it started.
limit=${FX_BROWSER_RUN_LIMIT:-900}
silence=${FX_BROWSER_RUN_SILENCE:-180}

# The browser processes' CPU use and stacks: busy means a script loop, idle in a wait means a blocked GPU or browser call.
record_hang() {
  local dir="$artifacts_dir/hang" pids pid
  mkdir -p "$dir"
  # Playwright starts the browser in a process group of its own, so it is found by parent.
  pids=$(ps -axo pid=,ppid= | awk -v root="$1" '
    { parent[$1] = $2 }
    END { for (pid in parent) { for (at = pid; at > 1 && at != root; at = parent[at]); if (at == root) print pid } }')
  ps -o pid=,ppid=,%cpu=,state=,command= -p "$(echo "$pids" | paste -sd, -)" > "$dir/processes.txt"
  pids=$(awk '/--type=(renderer|gpu-process)/ { print $1 }' "$dir/processes.txt")
  if [ -n "$pids" ] && command -v sample > /dev/null; then
    for pid in $pids; do sample "$pid" 2 -file "$dir/$pid.txt" > /dev/null 2>&1 & done
    sleep 20  # not wait: sampling a process stuck in the GPU driver can take minutes
  fi
  echo "stacks of its browser processes: $dir"
}

# Vitest only: Playwright's list names a test when it ends.
unfinished_files() {
  local plain file
  plain=$(sed $'s/\x1b\\[[0-9;]*m//g' "$1")
  sed -n 's|^\[file-start\] .*/\(test/browser/[^ ]*\)$|\1|p' <<< "$plain" | sort -u | while read -r file; do
    grep -qF "$file (" <<< "$plain" || echo "started but did not finish: $file"
  done
}

# Waits until run $1, which prints to $2, passes a limit, then stops it.
guard_run() {
  local size last='' quiet=0 elapsed=0 reason=
  while [ -z "$reason" ]; do
    sleep 5; elapsed=$((elapsed + 5)); quiet=$((quiet + 5))
    size=$(wc -c < "$2")
    [ "$size" = "$last" ] || { last=$size; quiet=0; }
    if [ "$quiet" -ge "$silence" ]; then reason="stopped after ${quiet}s without output"
    elif [ "$elapsed" -ge "$limit" ]; then reason="stopped after ${limit}s, the limit of one run"; fi
  done
  { echo "$reason"; unfinished_files "$2"; record_hang "$1"; } >&2
  kill -TERM -- -"$1"; sleep 10; kill -KILL -- -"$1"
}

limited() {
  local log=$1 run guard code
  shift
  set -m; "$@" & run=$!
  guard_run "$run" "$log" 2>&1 &
  guard=$!; set +m
  trap 'kill -TERM -- -'"$run"' -'"$guard"' 2>/dev/null; release' EXIT
  wait "$run"; code=$?
  kill -TERM -- -"$guard" 2>/dev/null
  trap release EXIT
  [ ! -f "${mine[0]}/shared" ] || echo "ran beside other runs: its times and frame rates mean nothing" >&3
  [ -z "$alone" ] || gpu_busy after >&3
  return "$code"
}

exec 3>&1
# tests <log its output goes to> [test args...]
tests() {
  local log=$1
  shift
  if [ -n "$e2e" ]; then limited "$log" pnpm exec vp exec playwright test "$@"
  else limited "$log" pnpm exec vp test run --project 'browser*' "$@"; fi
}
if [ -z "$out" ]; then
  pnpm exec vp build || exit
  [ -t 1 ] && export FORCE_COLOR=1  # tee is no terminal
  : > "$artifacts_dir/run.log"
  # Not a pipe: its subshell would run the trap that removes the lock a second time, when another run may hold it.
  # Named, since Vitest picks one that prints only failures when an agent runs it, which looks like a hang.
  reporter=default; [ -n "$e2e" ] && reporter=list
  tests "$artifacts_dir/run.log" --reporter="$reporter" "$@" > >(tee "$artifacts_dir/run.log") 2>&1
  exit
fi
NO_COLOR=1 pnpm exec vp build > "$out.build.log" 2>&1 || { echo "build failed, see $out.build.log"; exit 1; }
if [ -n "$e2e" ]; then
  PLAYWRIGHT_JSON_OUTPUT_NAME="$out.json" NO_COLOR=1 tests "$out.log" "$@" --reporter=list,json > "$out.log" 2>&1
else
  NO_COLOR=1 tests "$out.log" "$@" --reporter=default --reporter=json --outputFile.json="$out.json" > "$out.log" 2>&1
fi
code=$?
echo "exit $code" >> "$out.log"
grep -E "Test Files|Tests  |^ *[0-9]+ (passed|failed|flaky|skipped|did not run)|^(stopped after|started but did not finish|stacks of its browser)" "$out.log" | sed 's/^ *//'
echo "exit $code"
exit $code
