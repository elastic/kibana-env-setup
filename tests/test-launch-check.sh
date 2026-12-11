#!/usr/bin/env bash
# ============================================================
#  test-launch-check.sh — tests for the checks around restart
#
#  require_docker_for_session: refuses before anything is stopped when serverless ES cannot start.
#  watch_session_launch: shows kbn-start's "Error:" lines and always prints the attach command.
#  docker, tmux and sleep are stubbed.
# ============================================================

_SELF_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")")" && pwd)"
source "$_SELF_DIR/test-helpers.sh"

RED=''; GREEN=''; YELLOW=''; BLUE=''; BOLD=''; NC=''

# ── stubs ─────────────────────────────────────────────────
DOCKER_UP=true
SERVERLESS_TYPE=""
PANE_TEXT=""
docker() { [[ "$DOCKER_UP" == true ]]; }
get_serverless_type() { echo "$SERVERLESS_TYPE"; }
tmux() { [[ "$1" == "capture-pane" ]] && printf '%s\n' "$PANE_TEXT"; return 0; }
sleep() { :; }

load_fn require_docker_for_session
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

it "refuses for serverless when Docker is down, and says what to do"
  DOCKER_UP=false; SERVERLESS_TYPE="observability"
  output=$(require_docker_for_session /x 2>&1)
  code=$?
  assert_exit_code 1 $code
  it "names Docker and the fix"
  assert_contains "$output" "Docker is not running"
  it "mentions Rancher Desktop"
  assert_contains "$output" "Rancher Desktop"

describe "watch_session_launch"

it "shows the Error line from the pane and the retry command"
  PANE_TEXT=$'▶ Running pnpm kbn bootstrap...\nError: Docker is not running — serverless ES needs it.'
  output=$(watch_session_launch kibana-serverless serverless 2>&1)
  assert_contains "$output" "Kibana did not start"
  it "includes the error text"
  assert_contains "$output" "Docker is not running"
  it "tells how to run it again"
  assert_contains "$output" "restart serverless"

it "does not report an error when the pane is clean"
  PANE_TEXT=$'▶ Switching node version...\n▶ Running pnpm kbn bootstrap...'
  output=$(watch_session_launch kibana-feat feat 2>&1)
  assert_not_contains "$output" "did not start"

it "always prints how to attach"
  assert_contains "$output" "attach feat"

print_summary
