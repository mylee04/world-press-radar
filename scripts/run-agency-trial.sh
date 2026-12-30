#!/bin/bash
set -euo pipefail
umask 077
project="$(cd "$(dirname "$0")/.." && pwd)"
if [ "${1:-}" != plan ]; then
  cd "${WPR_RUNTIME_DIR:-$HOME/srv/world-press-radar/repo}"
  source scripts/load-local-env.sh
  load_local_env
fi
cd "$project"
exec bun scripts/agency-trial.ts "$1" "${2:-$project/../output/agency-trial-2027}"
