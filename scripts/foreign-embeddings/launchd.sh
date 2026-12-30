#!/bin/bash
set -euo pipefail
label=com.wpr.foreign-embeddings
domain="gui/$(id -u)"
dir="${WPR_EMBEDDING_DIR:-$HOME/srv/world-press-radar/foreign-embeddings}"
file="$HOME/Library/LaunchAgents/$label.plist"
case "${1:-status}" in
 install)
  test -x "$dir/run.sh"
  if launchctl print "$domain/$label" >/dev/null 2>&1; then
    echo "Service is loaded"; exit 0
  fi
  if lsof -nP -iTCP:4197 -sTCP:LISTEN >/dev/null; then echo "Port 4197 is occupied"; exit 1; fi
  mkdir -p "$HOME/Library/LaunchAgents"
  python3 - "$file" "$label" "$dir" <<'PY'
import plistlib, sys, pathlib
file, label, folder = sys.argv[1:]
root = pathlib.Path(folder)
data = {'Label':label, 'WorkingDirectory':folder, 'ProgramArguments':[str(root/'run.sh')],
        'KeepAlive':True, 'ThrottleInterval':30, 'StandardErrorPath':str(root/'errors.log')}
with open(file, 'wb') as out:
    plistlib.dump(data,out)
PY
  launchctl bootstrap "$domain" "$file"
  ;;
 stop) launchctl bootout "$domain/$label";;
 status) launchctl print "$domain/$label" |grep -E 'state =|pid =';;
 *) echo 'Expected install, stop or status'; exit 1;;
esac
