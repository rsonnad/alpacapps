#!/bin/bash
# record-release-event.sh — record a release event that bump-version.sh had to
# defer because Supabase was slow or down. CI runs it as the last, non-blocking
# step of the release job (after the site artifact is built); it can also be run
# by hand with the "release-event-pending" artifact.
#
# Input: the pending file bump-version.sh wrote ($1 or RELEASE_PENDING_FILE):
#   { "payload": <record_release_event args>, "display_version": "...", "commit_shas": [...] }
#
# The RPC computes its own display_version; afterwards we overwrite it with the
# version that actually shipped, so the ledger matches the live site.
#
# Retries with backoff for about RECORD_RETRY_BUDGET seconds (default 240);
# exits non-zero if Supabase never answers (CI marks the step continue-on-error).

set -euo pipefail

PENDING_FILE="${1:-${RELEASE_PENDING_FILE:-}}"
[ -f "$PENDING_FILE" ] || { echo "No pending release event file; nothing to do."; exit 0; }
: "${SUPABASE_URL:?SUPABASE_URL is required}"
: "${SUPABASE_SERVICE_ROLE_KEY:?SUPABASE_SERVICE_ROLE_KEY is required}"
BUDGET="${RECORD_RETRY_BUDGET:-240}"

PAYLOAD=$(python3 -c "import json,sys; print(json.dumps(json.load(open(sys.argv[1]))['payload']))" "$PENDING_FILE")
VER=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['display_version'])" "$PENDING_FILE")
PUSH_SHA=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['payload']['p_push_sha'])" "$PENDING_FILE")
VER_JSON=$(python3 -c "import json,sys; print(json.dumps(sys.argv[1]))" "$VER")

api() { # method path body
  curl -sS --max-time 20 -o /dev/null -w "%{http_code}" -X "$1" "${SUPABASE_URL}/rest/v1/$2" \
    -H "apikey: ${SUPABASE_SERVICE_ROLE_KEY}" \
    -H "Authorization: Bearer ${SUPABASE_SERVICE_ROLE_KEY}" \
    -H "Content-Type: application/json" \
    -d "$3" 2>/dev/null || true
}

start=$(date +%s); delay=10; attempt=0
while :; do
  attempt=$((attempt + 1))
  code=$(api POST rpc/record_release_event "$PAYLOAD")
  if [[ "$code" =~ ^2 ]]; then
    echo "Recorded release event for $PUSH_SHA (attempt $attempt)."
    break
  fi
  elapsed=$(( $(date +%s) - start ))
  if [ "$elapsed" -ge "$BUDGET" ]; then
    echo "::error title=Release event not recorded::Supabase still failing (HTTP $code) after ${elapsed}s. The site is deployed as $VER; replay with the release-event-pending artifact once Supabase is healthy."
    exit 1
  fi
  echo "Attempt $attempt failed (HTTP $code); retrying in ${delay}s..."
  sleep "$delay"; delay=$(( delay * 2 > 60 ? 60 : delay * 2 ))
done

# Make the ledger match what shipped (best effort; each call bounded).
code=$(api PATCH "release_events?push_sha=eq.${PUSH_SHA}" "{\"display_version\":${VER_JSON}}")
echo "release_events.display_version -> $VER (HTTP $code)"
code=$(api PATCH "site_config?id=eq.1" "{\"version\":${VER_JSON},\"updated_at\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}")
echo "site_config.version -> $VER (HTTP $code)"
python3 -c "import json,sys; print('\n'.join(json.load(open(sys.argv[1])).get('commit_shas', [])))" "$PENDING_FILE" |
while IFS= read -r sha; do
  [ -z "$sha" ] && continue
  api PATCH "feature_requests?commit_sha=eq.${sha}&deployed_version=is.null" "{\"deployed_version\":${VER_JSON}}" >/dev/null
done
echo "Done."
