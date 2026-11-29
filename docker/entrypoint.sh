#!/bin/bash
set -euo pipefail
APP="$HEY_CLAUDE_ROOT"

mkdir -p "$APP"
cp -R /opt/hey-claude/. "$APP/" # Code aktualisieren, Zustandsdateien bleiben
[ -f "$APP/CLAUDE.md" ] || cp "$APP/CLAUDE.md.de" "$APP/CLAUDE.md"
cat >"$APP/config.json" <<'EOF'
{"alexa":{"amazonDomain":"amazon.de","alexaServiceHost":"layla.amazon.de"},
 "network":{"laptop":"localhost"}}
EOF
cd "$APP"

case "${1:-run}" in
auth) cd core/alexa && exec node auth.js ;;
test) cd core/alexa && exec node control.js speak "Hallo, hier ist Claude" ;;
run)
  [ -f core/alexa/cookie_data.json ] || {
    echo "Kein Alexa-Login, erst 'auth' ausführen"
    exit 1
  }
  [ -n "${CLAUDE_CODE_OAUTH_TOKEN:-}" ] || {
    echo "CLAUDE_CODE_OAUTH_TOKEN fehlt"
    exit 1
  }
  touch failed_alexa_conversations.jsonl all_alexa_conversations.jsonl watch.log STATE.md
  node core/poller.js &
  bash core/watch.sh &
  tail -n0 -F watch.log &
  wait -n
  echo "Ein Prozess ist beendet, Container wird neu gestartet"
  exit 1
  ;;
*) exec "$@" ;;
esac
