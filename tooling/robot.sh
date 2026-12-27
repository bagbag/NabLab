#!/bin/bash
# Usage: pnpm robot <scene ids or ranges of places in the catalogue, e.g. 1-24>
# Plays the scenes and leaves a contact sheet (tooling/robot.spec.mjs), through the browser queue.
cd "$(dirname "$0")/.." || exit 2
[ $# -gt 0 ] || { echo "usage: pnpm robot <scene ids or ranges, e.g. 1-24>"; exit 2; }
ROBOT_SCENES="$*" bash tooling/browser-run.sh --e2e --config tooling/robot.config.mjs
