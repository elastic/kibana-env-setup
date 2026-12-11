#!/usr/bin/env bash
# ============================================================
#  test-stop.sh — tests for the stop command
#
#  tmux and the real stopping are stubbed: the tests check which sessions get stopped,
#  with which ports, and which are skipped.
# ============================================================

_SELF_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")")" && pwd)"
source "$_SELF_DIR/test-helpers.sh"

RED=''; GREEN=''; YELLOW=''; BLUE=''; BOLD=''; NC=''

WORKTREE_BASE="$TEST_DIR/worktrees"
KIBANA_MAIN_DIR="$TEST_DIR/kibana"
STATE_FILE="$TEST_DIR/state"
STOP_LOG="$TEST_DIR/stopped.log"

write_yml() {  # write_yml <dir> <kibana port> [es port]  (no ES port = remote ES)
  mkdir -p "$1/config"
  { echo "server:"; echo "  port: $2"; echo "elasticsearch:"; echo "  hosts:"
    if [[ -n "${3:-}" ]]; then echo "    - \"http://localhost:$3\""; else echo "    - \"https://remote.example:443\""; fi
  } > "$1/config/kibana.dev.yml"
}
write_yml "$KIBANA_MAIN_DIR" 5602 9201
write_yml "$WORKTREE_BASE/my-feat" 5601 9200
write_yml "$WORKTREE_BASE/pr-review" 5603 9202
write_yml "$WORKTREE_BASE/remote-one" 5604
echo "FEAT_BRANCH=feature/my-feat" > "$STATE_FILE"
echo "FEAT_DIR=$WORKTREE_BASE/my-feat" >> "$STATE_FILE"

# ── stubs ─────────────────────────────────────────────────
SESSIONS="kibana-main kibana-feat kibana-pr-review kibana-remote-one other-session"
IDLE=""
tmux() {
  case "$1" in
    list-sessions) printf '%s\n' $SESSIONS ;;
    has-session)   [[ " $SESSIONS " == *" $3 "* ]] ;;
    display-message) local s="${4%%:*}"; echo "$WORKTREE_BASE/${s#kibana-}" ;;
  esac
}
session_servers_idle() { [[ " $IDLE " == *" $1 "* ]]; }
stop_session_servers() { echo "$1 $3 $4 $5" >> "$STOP_LOG"; }
FLEET_LOG="$TEST_DIR/fleet.log"
stop_fleet_containers() { echo "$1" >> "$FLEET_LOG"; }

load_fn read_session_ports
load_fn branch_to_session
load_fn session_dir
load_fn session_for_dir
load_fn cmd_stop

describe "stop"

it "stop all stops every running kibana-* session with its own ports"
  : > "$STOP_LOG"
  output=$(cmd_stop 2>&1)
  log=$(cat "$STOP_LOG")
  assert_contains "$log" "kibana-main 5602 9201 false"
  assert_contains "$log" "kibana-feat 5601 9200 false"
  assert_contains "$log" "kibana-pr-review 5603 9202 false"
  assert_not_contains "$log" "other-session"
  assert_contains "$output" "Stopped 4 session(s)"

it "passes remote ES on, so ES is not touched"
  assert_contains "$(cat "$STOP_LOG")" "kibana-remote-one 5604 9200 true"

it "skips sessions that are already stopped"
  : > "$STOP_LOG"; IDLE="kibana-main kibana-remote-one"
  output=$(cmd_stop all 2>&1)
  assert_not_contains "$(cat "$STOP_LOG")" "kibana-main"
  assert_contains "$output" "kibana-main: already stopped"
  assert_contains "$output" "Stopped 2 session(s), 2 already stopped"
  IDLE=""

it "stop feat stops only kibana-feat, in the folder from the state file"
  : > "$STOP_LOG"
  cmd_stop feat >/dev/null 2>&1
  assert_eq "kibana-feat 5601 9200 false" "$(cat "$STOP_LOG")"

it "stop <branch> stops only that session"
  : > "$STOP_LOG"
  cmd_stop pr-review >/dev/null 2>&1
  assert_eq "kibana-pr-review 5603 9202 false" "$(cat "$STOP_LOG")"

it "stops the Synthetics containers of each stopped worktree"
  : > "$FLEET_LOG"
  cmd_stop pr-review >/dev/null 2>&1
  assert_eq "$WORKTREE_BASE/pr-review" "$(cat "$FLEET_LOG")"

it "stops them for an already stopped session too"
  : > "$FLEET_LOG"; IDLE="kibana-pr-review"
  cmd_stop pr-review >/dev/null 2>&1
  assert_eq "$WORKTREE_BASE/pr-review" "$(cat "$FLEET_LOG")"
  IDLE=""

it "finds the session of a worktree folder, including main and feat"
  assert_eq "kibana-pr-review" "$(session_for_dir "$WORKTREE_BASE/pr-review")"

it "finds main by its folder"
  assert_eq "kibana-main" "$(session_for_dir "$KIBANA_MAIN_DIR")"

it "finds feat by the folder in the state file, and ignores a trailing slash"
  assert_eq "kibana-feat" "$(session_for_dir "$WORKTREE_BASE/my-feat/")"

it "finds nothing for a folder no session runs"
  assert_eq "" "$(session_for_dir "$TEST_DIR/elsewhere")"

it "stop <folder> stops only that worktree's session"
  : > "$STOP_LOG"
  cmd_stop "$WORKTREE_BASE/pr-review" >/dev/null 2>&1
  assert_eq "kibana-pr-review 5603 9202 false" "$(cat "$STOP_LOG")"

it "stop <folder> says so, and fails, when no session runs it"
  output=$(cmd_stop "$TEST_DIR/elsewhere" 2>&1)
  code=$?
  assert_contains "$output" "No tmux session runs the worktree"

it "returns a failure for it"
  assert_exit_code 1 $code

it "says so when the session is not running"
  output=$(cmd_stop no-such-branch 2>&1)
  assert_contains "$output" "is not running"

it "says so when no sessions run at all"
  SESSIONS="other-session"
  output=$(cmd_stop 2>&1)
  assert_contains "$output" "No Kibana sessions are running"

print_summary
