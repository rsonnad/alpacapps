#!/bin/bash
# bump-version.sh — record a release event in Supabase, rewrite version strings
# in all HTML files, and write version.json.
#
# Called by CI (GitHub Action) on every push to main.
# Idempotent per push SHA: repeated runs return the same sequence number.
#
# Uses Supabase REST API (HTTPS) — no psql or direct DB connections needed.
#
# Usage:  ./scripts/bump-version.sh [--model CODE] [--source SRC]

set -euo pipefail

# ── helpers ──────────────────────────────────────────────────────────
json_esc() { printf "%s" "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }

# ── parse args / env ─────────────────────────────────────────────────
MODEL="${AAP_MODEL_CODE:-}"
SOURCE="${RELEASE_SOURCE:-}"
PUSH_SHA="${RELEASE_PUSH_SHA:-}"
ACTOR="${RELEASE_ACTOR_LOGIN:-}"
BRANCH="${RELEASE_BRANCH:-}"
FROM_SHA="${RELEASE_COMPARE_FROM_SHA:-}"
TO_SHA="${RELEASE_COMPARE_TO_SHA:-}"
PUSHED_AT="${RELEASE_PUSHED_AT:-}"

while [[ $# -gt 0 ]]; do
  case $1 in
    --model)  MODEL="$2";  shift 2 ;;
    --source) SOURCE="$2"; shift 2 ;;
    *) echo "Unknown: $1" >&2; exit 1 ;;
  esac
done

# ── resolve Supabase API credentials ────────────────────────────────
SUPABASE_URL="${SUPABASE_URL:-}"
SUPABASE_SERVICE_ROLE_KEY="${SUPABASE_SERVICE_ROLE_KEY:-}"
# Missing credentials no longer block a deploy: the RPC is skipped and the
# version is computed locally (see step 1).
[ -z "$SUPABASE_URL" ] && echo "WARN: SUPABASE_URL is not set; release event will be deferred" >&2
[ -z "$SUPABASE_SERVICE_ROLE_KEY" ] && echo "WARN: SUPABASE_SERVICE_ROLE_KEY is not set; release event will be deferred" >&2

PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$PROJECT_ROOT"

# ── defaults from git / env ──────────────────────────────────────────
[ -z "$PUSH_SHA" ]  && PUSH_SHA=$(git rev-parse HEAD 2>/dev/null || echo "")
[ -z "$TO_SHA" ]    && TO_SHA="$PUSH_SHA"
[ -z "$BRANCH" ]    && BRANCH=$(git branch --show-current 2>/dev/null || echo "main")
[ -z "$ACTOR" ]     && ACTOR=$(git log -1 --pretty='%an' 2>/dev/null || echo "${USER:-unknown}")
[ -z "$SOURCE" ]    && SOURCE="local-script"
[ -z "$PUSHED_AT" ] && PUSHED_AT=$(date -u +"%Y-%m-%dT%H:%M:%SZ")

if [ -z "$MODEL" ]; then
  case "$BRANCH" in
    claude/*) MODEL="claude" ;; gemini/*) MODEL="gemini" ;;
    gpt/*)    MODEL="gpt" ;;    cursor/*) MODEL="cursor" ;;
    *)        MODEL="cur" ;;
  esac
fi

# Machine name
MACHINE="${AAP_MACHINE_NAME:-}"
[ -z "$MACHINE" ] && [ -f "$PROJECT_ROOT/.machine-name" ] && MACHINE=$(head -1 "$PROJECT_ROOT/.machine-name" | tr -d '\r')
[ -z "$MACHINE" ] && command -v scutil >/dev/null 2>&1 && MACHINE=$(scutil --get ComputerName 2>/dev/null || true)
[ -z "$MACHINE" ] && MACHINE=$(hostname -s 2>/dev/null || hostname 2>/dev/null || echo "unknown")

# ── gather commits in the push range ─────────────────────────────────
RANGE=""
if [ -n "$FROM_SHA" ] && [ "$FROM_SHA" != "0000000000000000000000000000000000000000" ]; then
  RANGE="$FROM_SHA..$TO_SHA"
elif [ -n "$TO_SHA" ]; then
  RANGE="$TO_SHA~1..$TO_SHA"
fi

COMMITS_JSON="[]"
COMMITS_FOR_DB="[]"
if [ -n "$RANGE" ]; then
  LOG=$(git log --reverse --pretty=format:'%H%x1f%h%x1f%an%x1f%ae%x1f%cI%x1f%s' "$RANGE" 2>/dev/null || true)
  if [ -n "$LOG" ]; then
    DB_ENTRIES=""
    VJ_ENTRIES=""
    while IFS=$'\x1f' read -r sha short aname aemail cat subj; do
      [ -z "$sha" ] && continue
      # For version.json (simple)
      [ -n "$VJ_ENTRIES" ] && VJ_ENTRIES="$VJ_ENTRIES,"
      VJ_ENTRIES="$VJ_ENTRIES{\"sha\":\"$(json_esc "$short")\",\"message\":\"$(json_esc "$subj")\",\"author\":\"$(json_esc "$aname")\"}"
      # For DB (full)
      [ -n "$DB_ENTRIES" ] && DB_ENTRIES="$DB_ENTRIES,"
      DB_ENTRIES="$DB_ENTRIES{\"sha\":\"$(json_esc "$sha")\",\"short\":\"$(json_esc "$short")\",\"author_name\":\"$(json_esc "$aname")\",\"author_email\":\"$(json_esc "$aemail")\",\"committed_at\":\"$(json_esc "$cat")\",\"message\":\"$(json_esc "$subj")\"}"
    done <<< "$LOG"
    [ -n "$VJ_ENTRIES" ] && COMMITS_JSON="[$VJ_ENTRIES]"
    [ -n "$DB_ENTRIES" ] && COMMITS_FOR_DB="[$DB_ENTRIES]"
  fi
fi

COMMIT_COUNT=$(echo "$COMMITS_FOR_DB" | python3 -c "import sys,json;print(len(json.loads(sys.stdin.read())))" 2>/dev/null || echo 0)

# ── 1) record release event via Supabase REST API ───────────────────
META="{\"workflow\":\"bump-version.sh\",\"commit_count\":$COMMIT_COUNT,\"commit_summaries\":$COMMITS_FOR_DB}"

RPC_PAYLOAD=$(python3 -c "
import json, sys
payload = {
    'p_push_sha': sys.argv[1],
    'p_branch': sys.argv[2],
    'p_compare_from_sha': sys.argv[3] if sys.argv[3] else None,
    'p_compare_to_sha': sys.argv[4],
    'p_pushed_at': sys.argv[5],
    'p_actor_login': sys.argv[6],
    'p_actor_id': None,
    'p_source': sys.argv[7],
    'p_model_code': sys.argv[8] if sys.argv[8] else None,
    'p_machine_name': sys.argv[9] if sys.argv[9] else None,
    'p_metadata': json.loads(sys.argv[10]),
    'p_commits': json.loads(sys.argv[11])
}
print(json.dumps(payload))
" "$PUSH_SHA" "$BRANCH" "$FROM_SHA" "$TO_SHA" "$PUSHED_AT" "$ACTOR" "$SOURCE" "$MODEL" "$MACHINE" "$META" "$COMMITS_FOR_DB")

# A static-site deploy must never be blocked by Supabase. Try the RPC briefly;
# if Supabase is slow or down, compute the version locally from the committed
# version.json and hand the event to a later, non-blocking CI job
# (scripts/record-release-event.sh, last step of the release job) via $RELEASE_PENDING_FILE.
RPC_MAX_TIME="${RELEASE_RPC_MAX_TIME:-20}"
RPC_ATTEMPTS="${RELEASE_RPC_ATTEMPTS:-3}"
{ [ -z "$SUPABASE_URL" ] || [ -z "$SUPABASE_SERVICE_ROLE_KEY" ]; } && RPC_ATTEMPTS=0
PENDING_FILE="${RELEASE_PENDING_FILE:-}"
RECORDED=false
SEQ=""; VER=""; R_AT=""; R_ACT=""; R_SRC=""

parse_field() { python3 -c "import json,sys; d=json.load(sys.stdin); v=d.get(sys.argv[1]); print('' if v is None else v)" "$1" 2>/dev/null || true; }

echo "Recording release event via REST API (up to $RPC_ATTEMPTS tries, ${RPC_MAX_TIME}s each)..."
for attempt in $(seq 1 "$RPC_ATTEMPTS"); do
  API_RESULT=$(curl -sS --max-time "$RPC_MAX_TIME" -w "\n%{http_code}" -X POST \
    "${SUPABASE_URL}/rest/v1/rpc/record_release_event" \
    -H "apikey: ${SUPABASE_SERVICE_ROLE_KEY}" \
    -H "Authorization: Bearer ${SUPABASE_SERVICE_ROLE_KEY}" \
    -H "Content-Type: application/json" \
    -H "Prefer: return=representation" \
    -d "$RPC_PAYLOAD" 2>&1) || true
  HTTP_CODE=$(echo "$API_RESULT" | tail -1)
  API_BODY=$(echo "$API_RESULT" | sed '$d')
  if [[ "$HTTP_CODE" =~ ^2[0-9][0-9]$ ]]; then
    SEQ=$(echo "$API_BODY" | parse_field seq)
    VER=$(echo "$API_BODY" | parse_field display_version)
    R_AT=$(echo "$API_BODY" | parse_field pushed_at)
    R_ACT=$(echo "$API_BODY" | parse_field actor_login)
    R_SRC=$(echo "$API_BODY" | parse_field source)
    if [ -n "$VER" ] && [ -n "$SEQ" ]; then RECORDED=true; break; fi
  fi
  echo "WARN: release RPC attempt $attempt failed (HTTP $HTTP_CODE): $(echo "$API_BODY" | head -c 300)" >&2
  [ "$attempt" -lt "$RPC_ATTEMPTS" ] && sleep $((attempt * 5))
done

if [ "$RECORDED" = true ]; then
  # After a deferred (fallback) release the DB's day counter can lag behind
  # what already shipped. Never reissue a daily number: if the committed
  # version.json is from the same day with NN >= the DB's, take its NN + 1 and
  # store that in the ledger too.
  FIXED_VER=$(python3 - "$VER" "$PROJECT_ROOT/version.json" <<'PYEOF' || true
import json, re, sys
ver = sys.argv[1]
m = re.match(r'v(\d{6})\.(\d+)( .*)?$', ver)
try:
    prev = json.load(open(sys.argv[2]))
except Exception:
    prev = {}
p = re.match(r'v(\d{6})\.(\d+)', str(prev.get('version', '')))
if m and p and p.group(1) == m.group(1) and int(p.group(2)) >= int(m.group(2)):
    print(f"v{m.group(1)}.{int(p.group(2)) + 1:02d}{m.group(3) or ''}")
PYEOF
  )
  if [ -n "$FIXED_VER" ] && [ "$FIXED_VER" != "$VER" ]; then
    echo "DB day counter lagged ($VER); using $FIXED_VER"
    VER="$FIXED_VER"
    curl -s --max-time 10 -X PATCH \
      "${SUPABASE_URL}/rest/v1/release_events?push_sha=eq.${PUSH_SHA}" \
      -H "apikey: ${SUPABASE_SERVICE_ROLE_KEY}" \
      -H "Authorization: Bearer ${SUPABASE_SERVICE_ROLE_KEY}" \
      -H "Content-Type: application/json" \
      -d "{\"display_version\":\"$(json_esc "$VER")\"}" >/dev/null 2>&1 || true
  fi
fi

if [ "$RECORDED" != true ]; then
  # Local fallback: same vYYMMDD.NN H:MMa format (America/Chicago), counter and
  # release number continued from the committed version.json.
  IFS=$'\t' read -r VER SEQ < <(python3 - "$PUSHED_AT" "$PROJECT_ROOT/version.json" <<'PYEOF'
import json, sys, re
from datetime import datetime
from zoneinfo import ZoneInfo
ts = datetime.fromisoformat(sys.argv[1].replace('Z', '+00:00')).astimezone(ZoneInfo('America/Chicago'))
day = ts.strftime('%y%m%d')
try:
    prev = json.load(open(sys.argv[2]))
except Exception:
    prev = {}
m = re.match(r'v(\d{6})\.(\d+)', str(prev.get('version', '')))
nn = int(m.group(2)) + 1 if m and m.group(1) == day else 1
rel = prev.get('release')
rel = rel + 1 if isinstance(rel, int) else 0
hour = ts.hour % 12 or 12
print(f"v{day}.{nn:02d} {hour}:{ts.minute:02d}{'a' if ts.hour < 12 else 'p'}\t{rel}")
PYEOF
  )
  echo "WARN: Supabase unavailable; using local version $VER (release $SEQ). Deploy continues; event recording deferred." >&2
  echo "::warning title=Release event deferred::Supabase record_release_event failed; shipped $VER without it. A later CI step will retry."
  if [ -n "$PENDING_FILE" ]; then
    python3 -c "
import json, sys
json.dump({'payload': json.loads(sys.argv[1]), 'display_version': sys.argv[2], 'commit_shas': [c['sha'] for c in json.loads(sys.argv[3])]}, open(sys.argv[4], 'w'))
" "$RPC_PAYLOAD" "$VER" "$COMMITS_FOR_DB" "$PENDING_FILE"
    echo "Pending release event written to $PENDING_FILE"
  fi
  [ -n "${GITHUB_OUTPUT:-}" ] && echo "pending=true" >> "$GITHUB_OUTPUT"
else
  [ -n "${GITHUB_OUTPUT:-}" ] && echo "pending=false" >> "$GITHUB_OUTPUT"
fi

[ -z "$R_AT" ]  && R_AT="$PUSHED_AT"
[ -z "$R_ACT" ] && R_ACT="$ACTOR"
[ -z "$R_SRC" ] && R_SRC="$SOURCE"

if [ "$RECORDED" = true ]; then
  # Keep legacy site_config in sync via REST API (best effort, bounded)
  curl -s --max-time 10 -X PATCH \
    "${SUPABASE_URL}/rest/v1/site_config?id=eq.1" \
    -H "apikey: ${SUPABASE_SERVICE_ROLE_KEY}" \
    -H "Authorization: Bearer ${SUPABASE_SERVICE_ROLE_KEY}" \
    -H "Content-Type: application/json" \
    -d "{\"version\":\"$(json_esc "$VER")\",\"updated_at\":\"$(date -u +"%Y-%m-%dT%H:%M:%SZ")\"}" \
    >/dev/null 2>&1 || true

  # ── 1b) backfill deployed_version for feature requests whose commit is in this push ──
  if [ -n "$COMMITS_FOR_DB" ] && [ "$COMMITS_FOR_DB" != "[]" ]; then
    SHAS=$(echo "$COMMITS_FOR_DB" | python3 -c "
import sys, json
for c in json.loads(sys.stdin.read()):
    print(c['sha'])
" 2>/dev/null || true)
    while IFS= read -r sha; do
      [ -z "$sha" ] && continue
      curl -s --max-time 10 -X PATCH \
        "${SUPABASE_URL}/rest/v1/feature_requests?commit_sha=eq.${sha}&deployed_version=is.null" \
        -H "apikey: ${SUPABASE_SERVICE_ROLE_KEY}" \
        -H "Authorization: Bearer ${SUPABASE_SERVICE_ROLE_KEY}" \
        -H "Content-Type: application/json" \
        -d "{\"deployed_version\":\"$(json_esc "$VER")\"}" \
        >/dev/null 2>&1 || true
    done <<< "$SHAS"
  fi
fi

# ── 2) rewrite version string in all HTML files ─────────────────────
# Strategy: target spans by attribute/class name (robust even if content is empty).
IS_GNU=false; sed --version 2>/dev/null | grep -q 'GNU' && IS_GNU=true

do_sed() {
  if [ "$IS_GNU" = true ]; then
    sed -i "$1" "$2"
  else
    sed -i '' "$1" "$2"
  fi
}

find . -name "*.html" -not -path "./.git/*" | while read -r f; do
  changed=false
  # 1) data-site-version spans: replace content between > and </
  if grep -q 'data-site-version' "$f"; then
    do_sed "s/\(data-site-version[^>]*>\)[^<]*/\1$VER/" "$f"
    changed=true
  fi
  # 2) site-nav__version spans: replace content between > and </
  if grep -q 'site-nav__version' "$f"; then
    do_sed "s/\(site-nav__version[^>]*>\)[^<]*/\1$VER/" "$f"
    changed=true
  fi
  # 3) Fallback: pattern-match any remaining version strings (v or r format)
  if grep -q '\(v[0-9]\{6\}\.[0-9]\{2\}\|r[0-9]\{9\}\)' "$f"; then
    PAT='\(v[0-9]\{6\}\.[0-9]\{2\}\( [0-9]\{1,2\}:[0-9]\{2\}[ap]\)\{0,1\}\|r[0-9]\{9\}\)'
    do_sed "s/$PAT/$VER/g" "$f"
    changed=true
  fi
done

# ── 3) write version.json ────────────────────────────────────────────
cat > "$PROJECT_ROOT/version.json" << ENDJSON
{
  "version": "$(json_esc "$VER")",
  "release": $SEQ,
  "sha": "$(json_esc "$(git rev-parse --short HEAD 2>/dev/null || echo unknown)")",
  "fullSha": "$(json_esc "$(git rev-parse HEAD 2>/dev/null || echo unknown)")",
  "actor": "$(json_esc "$R_ACT")",
  "source": "$(json_esc "$R_SRC")",
  "model": "$(json_esc "$MODEL")",
  "machine": "$(json_esc "$MACHINE")",
  "pushedAt": "$(json_esc "$R_AT")",
  "commits": $COMMITS_JSON
}
ENDJSON

# ── 4) output ────────────────────────────────────────────────────────
echo "$VER  [$MODEL]"
