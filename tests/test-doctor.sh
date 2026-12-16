#!/usr/bin/env bash
# ============================================================
#  test-doctor.sh — tests for the doctor command
#
#  Runs cmd_doctor against fake setups (temp dirs) and checks the
#  lines that matter: bare repo, missing template, healthy checkout,
#  hosts that do not resolve, exit code.
# ============================================================

_SELF_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")")" && pwd)"
source "$_SELF_DIR/test-helpers.sh"

RED=''; GREEN=''; YELLOW=''; BLUE=''; BOLD=''; NC=''

# Fake setup: a real git repo, a template, an nvm stub
KIBANA_MAIN_DIR="$TEST_DIR/kibana"
git init -q "$KIBANA_MAIN_DIR"
touch "$KIBANA_MAIN_DIR/.nvmrc"
mkdir -p "$TEST_DIR/config" "$TEST_DIR/nvm"
touch "$TEST_DIR/nvm/nvm.sh"
NVM_DIR="$TEST_DIR/nvm"
KIBANA_DEV_CONF="$TEST_DIR/kibana-dev.conf"; touch "$KIBANA_DEV_CONF"
TEMPLATE="$TEST_DIR/config/kibana.dev.yml.template"; touch "$TEMPLATE"
STATE_FILE="$TEST_DIR/none-state"
ES_DATA_BASE="$TEST_DIR/es_data"; mkdir -p "$ES_DATA_BASE"
START_MAIN=false
FEAT_KIBANA_PORT=5601; FEAT_ES_PORT=9200; MAIN_KIBANA_PORT=5602; MAIN_ES_PORT=9201
FEAT_HOST=localhost; MAIN_HOST=localhost
port_in_use() { return 1; }
# No real tmux sessions: doctor checks `tmux has-session -t kibana-main`, so a kibana-main
# running on the developer's machine would otherwise change the result.
tmux() { [[ "$1" == has-session ]] && return 1; command tmux "$@"; }

load_fn cmd_doctor

describe "doctor"

it "passes the Kibana checkout check for a normal git repo"
  output=$(cmd_doctor 2>&1)
  assert_contains "$output" "Kibana folder is a git work tree"

it "flags a repo that is marked bare, with the fix"
  git -C "$KIBANA_MAIN_DIR" config core.bare true
  output=$(cmd_doctor 2>&1)
  assert_contains "$output" "flagged as a bare repository"
  assert_contains "$output" "config core.bare false"
  git -C "$KIBANA_MAIN_DIR" config core.bare false

it "flags a Kibana folder that is not a git repository"
  KIBANA_MAIN_DIR="$TEST_DIR/plain"; mkdir -p "$KIBANA_MAIN_DIR"
  output=$(cmd_doctor 2>&1)
  assert_contains "$output" "is not a git repository"
  KIBANA_MAIN_DIR="$TEST_DIR/kibana"

it "flags a missing template and names the .example to copy"
  rm "$TEMPLATE"
  output=$(cmd_doctor 2>&1)
  assert_contains "$output" "is missing"
  assert_contains "$output" "kibana.dev.yml.template.example"
  touch "$TEMPLATE"

it "flags a host name that does not resolve"
  FEAT_HOST="no-such-host-$$.invalid"
  output=$(cmd_doctor 2>&1)
  assert_contains "$output" "does not resolve"
  FEAT_HOST=localhost

it "reports kibana-main as off by default"
  output=$(cmd_doctor 2>&1)
  assert_contains "$output" "kibana-main is off"

it "says a checkout's Node version is installed"
  START_MAIN=true
  echo "24.21.0" > "$KIBANA_MAIN_DIR/.nvmrc"
  mkdir -p "$NVM_DIR/versions/node/v24.21.0"
  output=$(cmd_doctor 2>&1)
  assert_contains "$output" "kibana-main: Node 24.21.0 installed"

it "warns, without failing, when a checkout's Node version is missing"
  echo "24.99.0" > "$KIBANA_MAIN_DIR/.nvmrc"
  output=$(cmd_doctor 2>&1)
  assert_contains "$output" "Node 24.99.0 is not installed yet; the next start installs it"
  assert_not_contains "$output" "data hub"
  START_MAIN=false

it "returns a non-zero exit code when something is wrong"
  rm "$TEMPLATE"
  cmd_doctor >/dev/null 2>&1; code=$?
  assert_eq "1" "$code"
  touch "$TEMPLATE"

print_summary
