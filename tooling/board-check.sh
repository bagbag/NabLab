#!/usr/bin/env sh
# Board change-request checks (the `file code` contract): each failed step prints `package.json <script>-failed` on
# stdout; tool output goes to stderr. Exit 0: all passed, 1: a step failed, 2: the check could not run. Browser tests
# stay out: they share the GPU queue across sessions (README "Build and test").
set -u
cd "$(git rev-parse --show-toplevel)" || exit 2
command -v pnpm >/dev/null || { echo "board-check: pnpm not found" >&2; exit 2; }

failed=0
for script in typecheck:app typecheck:worker typecheck:tooling test format:check lint; do
  echo "-> pnpm $script" >&2
  if ! pnpm "$script" >&2; then
    echo "package.json $script-failed"
    failed=1
  fi
done
exit "$failed"
