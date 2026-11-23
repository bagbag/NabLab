#!/usr/bin/env sh
# Board change-request setup: installs the locked dependencies that tooling/board-check.sh uses.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
