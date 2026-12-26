#!/bin/bash
# Usage: pnpm previews [scene ids]
# Takes the scene browser's pictures into source/public/previews. All scenes go in several runs, so that each gives
# the browser queue back within about 3 minutes.
cd "$(dirname "$0")/.." || exit 2
take() { bash tooling/browser-run.sh --e2e --config tooling/previews.config.mjs "$@"; }
if [ $# -gt 0 ]; then
  take -g " ($(IFS='|'; echo "$*"))$"
  exit
fi
failed=0
for part in 1 2 3 4; do take --shard="$part/4" || failed=1; done
exit $failed
