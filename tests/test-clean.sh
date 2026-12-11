#!/usr/bin/env bash
# ============================================================
#  test-clean.sh — tests for the clean command logic
#
#  Tests ES data listing, deletion by name, feat alias,
#  main alias, clean all, and edge cases.
# ============================================================

_SELF_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")")" && pwd)"
source "$_SELF_DIR/test-helpers.sh"

# ── Setup: extract cmd_clean from dev-start.sh ───────────
# Colors needed by the function
RED='\033[0;31m'
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
BOLD='\033[1m'
NC='\033[0m'

# Config overrides — point at temp dirs so tests don't touch real data
ES_DATA_BASE="$TEST_DIR/es_data"
STATE_FILE="$TEST_DIR/kibana-dev-state"
MAIN_DATA_FOLDER="main-cluster"

# Extract cmd_clean from dev-start.sh
eval "$(sed -n '/^cmd_clean()/,/^}/p' "$PROJECT_DIR/dev-start.sh")"
eval "$(sed -n '/^offer_delete_es_data()/,/^}/p' "$PROJECT_DIR/dev-start.sh")"
eval "$(sed -n '/^clean_orphans()/,/^}/p' "$PROJECT_DIR/dev-start.sh")"


# ══════════════════════════════════════════════════════════
#  CLEAN — LISTING (no argument)
# ══════════════════════════════════════════════════════════

describe "clean — listing"

it "shows usage when no data directory exists"
  rm -rf "$ES_DATA_BASE"
  output=$(cmd_clean 2>&1)
  assert_contains "$output" "no ES data directory found"

it "lists existing data folders with usage instructions"
  mkdir -p "$ES_DATA_BASE/main-cluster" "$ES_DATA_BASE/slo-filters"
  echo "test" > "$ES_DATA_BASE/main-cluster/data.bin"
  echo "test" > "$ES_DATA_BASE/slo-filters/data.bin"
  output=$(cmd_clean 2>&1)
  # Verify both folders appear and usage is shown
  if [[ "$output" == *"main-cluster"* && "$output" == *"slo-filters"* && "$output" == *"Usage:"* ]]; then
    pass
  else
    fail "expected listing to contain both folders and usage instructions"
  fi


# ══════════════════════════════════════════════════════════
#  CLEAN — BY NAME
# ══════════════════════════════════════════════════════════

describe "clean — by name"

it "deletes a specific data folder"
  mkdir -p "$ES_DATA_BASE/test-cluster"
  echo "data" > "$ES_DATA_BASE/test-cluster/indices.bin"
  cmd_clean "test-cluster" > /dev/null 2>&1
  if [[ -d "$ES_DATA_BASE/test-cluster" ]]; then
    fail "folder should have been deleted"
  else
    pass
  fi

it "leaves other folders untouched"
  mkdir -p "$ES_DATA_BASE/keep-me" "$ES_DATA_BASE/delete-me"
  echo "data" > "$ES_DATA_BASE/keep-me/data.bin"
  echo "data" > "$ES_DATA_BASE/delete-me/data.bin"
  cmd_clean "delete-me" > /dev/null 2>&1
  assert_file_exists "$ES_DATA_BASE/keep-me/data.bin"

it "shows warning for nonexistent folder"
  output=$(cmd_clean "nonexistent-cluster" 2>&1)
  assert_contains "$output" "No data folder found"


# ══════════════════════════════════════════════════════════
#  CLEAN — MAIN ALIAS
# ══════════════════════════════════════════════════════════

describe "clean main"

it "deletes main-cluster data"
  mkdir -p "$ES_DATA_BASE/main-cluster"
  echo "data" > "$ES_DATA_BASE/main-cluster/nodes.bin"
  cmd_clean "main" > /dev/null 2>&1
  if [[ -d "$ES_DATA_BASE/main-cluster" ]]; then
    fail "main-cluster folder should have been deleted"
  else
    pass
  fi


# ══════════════════════════════════════════════════════════
#  CLEAN — FEAT ALIAS
# ══════════════════════════════════════════════════════════

describe "clean feat"

it "resolves feat branch from state file"
  mkdir -p "$ES_DATA_BASE/slo-filters"
  echo "data" > "$ES_DATA_BASE/slo-filters/data.bin"
  cat > "$STATE_FILE" <<EOF
FEAT_BRANCH=feature/slo-filters
FEAT_DIR=/tmp/worktrees/slo-filters
EOF
  cmd_clean "feat" > /dev/null 2>&1
  if [[ -d "$ES_DATA_BASE/slo-filters" ]]; then
    fail "slo-filters folder should have been deleted"
  else
    pass
  fi

it "handles branch with path prefix (e.g. feature/my-thing)"
  mkdir -p "$ES_DATA_BASE/my-thing"
  echo "data" > "$ES_DATA_BASE/my-thing/data.bin"
  cat > "$STATE_FILE" <<EOF
FEAT_BRANCH=feature/my-thing
FEAT_DIR=/tmp/worktrees/my-thing
EOF
  cmd_clean "feat" > /dev/null 2>&1
  if [[ -d "$ES_DATA_BASE/my-thing" ]]; then
    fail "my-thing folder should have been deleted"
  else
    pass
  fi

it "shows error when no state file exists"
  rm -f "$STATE_FILE"
  output=$(cmd_clean "feat" 2>&1) || true
  assert_contains "$output" "No feat state found"


# ══════════════════════════════════════════════════════════
#  CLEAN — ALL
# ══════════════════════════════════════════════════════════

describe "clean all"

it "deletes entire ES data directory"
  mkdir -p "$ES_DATA_BASE/main-cluster" "$ES_DATA_BASE/feat-a" "$ES_DATA_BASE/feat-b"
  echo "data" > "$ES_DATA_BASE/main-cluster/data.bin"
  echo "data" > "$ES_DATA_BASE/feat-a/data.bin"
  echo "data" > "$ES_DATA_BASE/feat-b/data.bin"
  cmd_clean "all" > /dev/null 2>&1
  if [[ -d "$ES_DATA_BASE" ]]; then
    fail "entire es_data directory should have been deleted"
  else
    pass
  fi

it "shows warning when no data directory exists"
  rm -rf "$ES_DATA_BASE"
  output=$(cmd_clean "all" 2>&1)
  assert_contains "$output" "No ES data directory found"


# ══════════════════════════════════════════════════════════
#  KILL — ES data of the killed branch
# ══════════════════════════════════════════════════════════

describe "kill — offer_delete_es_data"

it "deletes the branch data with --delete-data"
  mkdir -p "$ES_DATA_BASE/my-branch" "$ES_DATA_BASE/other"
  offer_delete_es_data "my-branch" delete >/dev/null 2>&1
  if [[ -d "$ES_DATA_BASE/my-branch" ]]; then fail "my-branch data still exists"; else pass; fi

it "leaves other folders alone"
  if [[ -d "$ES_DATA_BASE/other" ]]; then pass; else fail "folder was deleted: $ES_DATA_BASE/other"; fi

it "keeps the data with --keep-data"
  mkdir -p "$ES_DATA_BASE/keep-me"
  offer_delete_es_data "keep-me" keep >/dev/null 2>&1
  if [[ -d "$ES_DATA_BASE/keep-me" ]]; then pass; else fail "folder was deleted: $ES_DATA_BASE/keep-me"; fi

it "keeps the data without a terminal (no prompt possible)"
  mkdir -p "$ES_DATA_BASE/no-tty"
  offer_delete_es_data "no-tty" ask </dev/null >/dev/null 2>&1
  if [[ -d "$ES_DATA_BASE/no-tty" ]]; then pass; else fail "folder was deleted: $ES_DATA_BASE/no-tty"; fi

it "never deletes the kibana-main data folder"
  mkdir -p "$ES_DATA_BASE/main-cluster"
  offer_delete_es_data "main-cluster" delete >/dev/null 2>&1
  if [[ -d "$ES_DATA_BASE/main-cluster" ]]; then pass; else fail "folder was deleted: $ES_DATA_BASE/main-cluster"; fi

it "does nothing when the branch has no data"
  offer_delete_es_data "ghost" delete >/dev/null 2>&1
  offer_delete_es_data "ghost" delete >/dev/null 2>&1; assert_exit_code 0 $?


# ══════════════════════════════════════════════════════════
#  CLEAN --orphans
# ══════════════════════════════════════════════════════════

describe "clean --orphans"

WORKTREE_BASE="$TEST_DIR/worktrees"
KIBANA_MAIN_DIR="$TEST_DIR/no-such-kibana"
setup_orphan_fixture() {
  rm -rf "$ES_DATA_BASE" "$WORKTREE_BASE"
  mkdir -p "$ES_DATA_BASE"/{main-cluster,live-wt,current-feat,gone-1,gone-2} "$WORKTREE_BASE/live-wt"
  echo 'FEAT_BRANCH="feature/current-feat"' > "$STATE_FILE"
}

it "lists only folders without a worktree, and not main-cluster or the feat branch"
  setup_orphan_fixture
  output=$(clean_orphans </dev/null 2>&1)
  assert_contains "$output" "gone-1"
  assert_not_contains "$output" "live-wt"
  assert_not_contains "$output" "current-feat"
  assert_not_contains "$output" "main-cluster"

it "deletes nothing without an answer"
  if [[ -d "$ES_DATA_BASE/gone-1" && -d "$ES_DATA_BASE/gone-2" ]]; then pass; else fail "orphans deleted without confirmation"; fi

it "deletes the orphans after y and keeps everything else"
  setup_orphan_fixture
  clean_orphans <<< "y" >/dev/null 2>&1
  if [[ ! -d "$ES_DATA_BASE/gone-1" && ! -d "$ES_DATA_BASE/gone-2" \
        && -d "$ES_DATA_BASE/live-wt" && -d "$ES_DATA_BASE/current-feat" && -d "$ES_DATA_BASE/main-cluster" ]]; then
    pass
  else
    fail "wrong set of folders deleted"
  fi

it "says so when there are no orphans"
  output=$(clean_orphans </dev/null 2>&1)
  assert_contains "$output" "No orphaned"


# ── Print results ─────────────────────────────────────────
print_summary
