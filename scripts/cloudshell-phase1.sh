#!/usr/bin/env bash
set -euo pipefail

# =========================================================================
# Ibra Production — Phase 1 Safe Cloud Shell Runner (Zero JSON Keys / Free)
#
# Runs:
#   1. Sets gcloud target project to ibra-production-web
#   2. Ensures Google ADC exists (without creating any Service Account JSON)
#   3. Verifies real Firebase Auth & Firestore connectivity via ADC
#   4. Assigns Custom Claim (admin: true) to the studio owner (non-destructive)
#   5. Tests DRAFT_firestore.rules in local Firebase Emulator (temporary config)
#   6. Runs backfill-availability in --dry-run mode ONLY (writes 0 live docs)
#
# Never modifies production firestore.rules/storage.rules, never deploys,
# never commits/pushes to Git, and never enables strict blocking flags.
# =========================================================================

PROJECT_ID="${FIREBASE_PROJECT_ID:-ibra-production-web}"
OWNER_EMAIL="${ADMIN_OWNER_EMAIL:-admin@ibraprod.online}"

echo "=== [1/6] Checking tools (node, gcloud, firebase, java) ==="
for cmd in node npm gcloud firebase java; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ERROR: Required command '$cmd' is missing." >&2
    exit 1
  fi
done

echo "=== [2/6] Configuring gcloud target project & ADC (Zero Service Account JSON) ==="
gcloud config set project "$PROJECT_ID" >/dev/null

if ! gcloud auth application-default print-access-token >/dev/null 2>&1; then
  echo "No active ADC token found. Launching gcloud auth application-default login..."
  gcloud auth application-default login
fi

gcloud auth application-default set-quota-project "$PROJECT_ID"

if [ ! -d node_modules ]; then
  echo "Installing dependencies with npm ci..."
  npm ci --no-audit --no-fund
fi

echo "=== [3/6] Verifying Firebase Admin ADC connection to $PROJECT_ID ==="
FIREBASE_PROJECT_ID="$PROJECT_ID" ADMIN_OWNER_EMAIL="$OWNER_EMAIL" node scripts/verify-admin-auth.mjs

echo "=== [4/6] Assigning & verifying Custom Claims (admin: true) for $OWNER_EMAIL ==="
FIREBASE_PROJECT_ID="$PROJECT_ID" ADMIN_OWNER_EMAIL="$OWNER_EMAIL" node scripts/set-admin-claims.mjs

echo "=== [5/6] Testing DRAFT_firestore.rules & atomic booking transactions in Firebase Emulator ==="
TMP_CONFIG="$(mktemp /tmp/firebase-draft-XXXXXX.json)"
cleanup() {
  rm -f "$TMP_CONFIG"
}
trap cleanup EXIT

cat > "$TMP_CONFIG" <<'EOF'
{
  "firestore": {
    "rules": "DRAFT_firestore.rules"
  },
  "storage": {
    "rules": "DRAFT_storage.rules"
  },
  "emulators": {
    "auth": { "host": "127.0.0.1", "port": 9099 },
    "firestore": { "host": "127.0.0.1", "port": 8080 },
    "singleProjectMode": true
  }
}
EOF

firebase --config "$TMP_CONFIG" --project "$PROJECT_ID" emulators:exec --only auth,firestore "node scripts/verify-phase1-rules.mjs"

echo "=== [6/6] Running Phase 1 backfill DRY-RUN preview (strictly read-only, 0 live writes) ==="
FIREBASE_PROJECT_ID="$PROJECT_ID" node scripts/backfill-availability.mjs --dry-run

echo ""
echo "======================================================================"
echo "Phase 1 safe verification & dry-run PASSED."
echo "Stopped BEFORE modifying live Firestore or deploying DRAFT rules."
echo "======================================================================"
