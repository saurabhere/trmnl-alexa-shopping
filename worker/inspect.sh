#!/usr/bin/env bash
# Read the plugin's health data straight from KV — no dashboard needed.
#
#   ./inspect.sh postmortems   why recent uninstallers left
#   ./inspect.sh broken        users whose display is failing right now
#   ./inspect.sh summary       install and health counts
#
# The KV namespace id is not committed (the repo is public), so pass it in:
#   export USERS_KV_ID=<id>      or   ./inspect.sh <cmd> <id>
#
# NOTE: `health:` and `token:` key names embed a user's bearer token, so this
# script never prints key names — only the non-reversible `ref` inside a value.
set -euo pipefail

NS="${2:-${USERS_KV_ID:-}}"
if [ -z "$NS" ]; then
  echo "Set USERS_KV_ID or pass the namespace id as the 2nd argument." >&2
  exit 1
fi
CMD="${1:-summary}"
# Run wrangler from a config-free directory: this repo's wrangler.toml carries an
# empty KV id (scrubbed for publication), which wrangler rejects before it will
# run any command at all.
WCWD="$(mktemp -d)"
trap 'rm -rf "$WCWD"' EXIT
kv_list() { npx wrangler kv key list --namespace-id "$NS" --remote --prefix "$1" --cwd "$WCWD" 2>/dev/null; }
kv_get()  { npx wrangler kv key get  --namespace-id "$NS" --remote "$1" --cwd "$WCWD" 2>/dev/null; }

case "$CMD" in
  postmortems)
    keys=$(kv_list "postmortem:" | jq -r '.[].name' | sort -r)
    [ -z "$keys" ] && { echo "No uninstalls recorded yet."; exit 0; }
    echo "Most recent uninstalls first:"; echo
    for k in $keys; do
      kv_get "$k" | jq -r '"  ref \(.ref)  left \(.uninstalledAt)
    state at exit : \(.finalState)\(if .finalReason then " (\(.finalReason))" else "" end)
    last worked   : \(.lastOkAt // "never")
    broken since  : \(.brokenSince // "-")
    installed for : \(if .installedDays != null then "\(.installedDays) days" else "unknown" end)
    locale        : \(.locale // "-")   failures: \(.failures)
"'
    done
    ;;
  broken)
    keys=$(kv_list "health:" | jq -r '.[].name')
    [ -z "$keys" ] && { echo "No health records yet (none written until a state change)."; exit 0; }
    found=0
    for k in $keys; do
      v=$(kv_get "$k")
      if [ "$(echo "$v" | jq -r '.state')" = "error" ]; then
        found=$((found+1))
        echo "$v" | jq -r '"  ref \(.ref)  \(.reason)  since \(.since)  lastOk \(.lastOkAt // "never")  (\(.failures) failures)"'
      fi
    done
    [ "$found" -eq 0 ] && echo "No users are currently in a failed state." || echo "
$found user(s) currently broken."
    ;;
  summary)
    echo "installs (token:)   $(kv_list 'token:'      | jq 'length')"
    echo "settings  (psid:)   $(kv_list 'psid:'       | jq 'length')"
    echo "emails    (email:)  $(kv_list 'email:'      | jq 'length')"
    echo "health records      $(kv_list 'health:'     | jq 'length')"
    echo "postmortems         $(kv_list 'postmortem:' | jq 'length')"
    ;;
  *) echo "Unknown command: $CMD (use postmortems | broken | summary)" >&2; exit 1 ;;
esac
