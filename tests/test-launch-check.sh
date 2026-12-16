#!/usr/bin/env bash
# ============================================================
#  test-launch-check.sh — tests for starting a session's servers
#
#  require_docker_for_session: refuses before anything is stopped when serverless ES cannot start.
#  launch_session_servers: types kbn-start into the left pane.
#  finish_session_launch / watch_session_launch: attach, or show kbn-start's "Error:" lines.
#  docker, tmux and sleep are stubbed.
# ============================================================

_SELF_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")")" && pwd)"
source "$_SELF_DIR/test-helpers.sh"

RED=''; GREEN=''; YELLOW=''; BLUE=''; BOLD=''; NC=''

# ── stubs ─────────────────────────────────────────────────
DOCKER_UP=true
SERVERLESS_TYPE=""
PANE_TEXT=""
HAVE_TERMINAL=true
KBN_START="/repo/scripts/kbn-start.sh"
KBN_EXTRA_ARGS=""
ATTACH_LOG="$TEST_DIR/attach.log"
SENT_LOG="$TEST_DIR/sent.log"
docker() { [[ "$DOCKER_UP" == true ]]; }
get_serverless_type() { echo "$SERVERLESS_TYPE"; }
tmux() {
  case "$1" in
    capture-pane) printf '%s\n' "$PANE_TEXT" ;;
    send-keys)    shift; shift; shift; echo "$*" >> "$SENT_LOG" ;;  # drop: send-keys -t <pane>
  esac
  return 0
}
sleep() { :; }
tmux_attach() { echo "$1" >> "$ATTACH_LOG"; }
have_terminal() { [[ "$HAVE_TERMINAL" == true ]]; }

load_fn require_docker_for_session
load_fn launch_session_servers
load_fn finish_session_launch
load_fn watch_session_launch

describe "require_docker_for_session"

it "passes for a stateful worktree even when Docker is down"
  DOCKER_UP=false; SERVERLESS_TYPE=""
  require_docker_for_session /x >/dev/null 2>&1
  assert_exit_code 0 $?

it "passes for serverless when Docker answers"
  DOCKER_UP=true; SERVERLESS_TYPE="observability"
  require_docker_for_session /x >/dev/null 2>&1
  assert_exit_code 0 $?

it "refuses for serverless when Docker is down"
  DOCKER_UP=false; SERVERLESS_TYPE="observability"
  output=$(require_docker_for_session /x 2>&1)
  assert_exit_code 1 $?

it "names Docker and the fix"
  assert_contains "$output" "Docker is not running"

it "mentions Rancher Desktop"
  assert_contains "$output" "Rancher Desktop"

describe "launch_session_servers"

it "types kbn-start with the ports, host and data folder"
  : > "$SENT_LOG"
  launch_session_servers kibana-feat 5601 9200 localhost my-feat >/dev/null 2>&1
  assert_contains "$(cat "$SENT_LOG")" "/repo/scripts/kbn-start.sh my-feat --kibana-port 5601 --es-port 9200 --host localhost Enter"

it "adds --no-watch when asked"
  : > "$SENT_LOG"
  launch_session_servers kibana-feat 5601 9200 localhost my-feat true >/dev/null 2>&1
  assert_contains "$(cat "$SENT_LOG")" "--no-watch"

describe "watch_session_launch"

it "shows the Error line from the pane and the retry command"
  PANE_TEXT=$'▶ Running pnpm kbn bootstrap...\nError: Docker is not running — serverless ES needs it.'
  output=$(watch_session_launch kibana-serverless serverless 2>&1)
  assert_contains "$output" "Kibana did not start"

it "includes the error text"
  assert_contains "$output" "Docker is not running"

it "tells how to run it again"
  assert_contains "$output" "restart serverless"

it "reports nothing when the pane is clean"
  PANE_TEXT=$'▶ Switching node version...\n▶ Running pnpm kbn bootstrap...'
  output=$(watch_session_launch kibana-feat feat 2>&1)
  assert_not_contains "$output" "did not start"

describe "finish_session_launch"

it "attaches when asked and a terminal is available"
  : > "$ATTACH_LOG"; HAVE_TERMINAL=true
  finish_session_launch kibana-feat feat true >/dev/null 2>&1
  assert_eq "kibana-feat" "$(cat "$ATTACH_LOG")"

it "does not attach when told not to"
  : > "$ATTACH_LOG"; HAVE_TERMINAL=true; PANE_TEXT=""
  finish_session_launch kibana-feat feat false >/dev/null 2>&1
  assert_eq "" "$(cat "$ATTACH_LOG")"

it "does not attach without a terminal"
  : > "$ATTACH_LOG"; HAVE_TERMINAL=false; PANE_TEXT=""
  finish_session_launch kibana-feat feat true >/dev/null 2>&1
  assert_eq "" "$(cat "$ATTACH_LOG")"

it "shows the error instead of attaching silently when not attaching"
  HAVE_TERMINAL=true
  PANE_TEXT=$'Error: Docker is not running'
  output=$(finish_session_launch kibana-feat feat false 2>&1)
  assert_contains "$output" "Docker is not running"

print_summary
