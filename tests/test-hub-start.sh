#!/usr/bin/env bash
# ============================================================
#  test-hub-start.sh — tests for hub/start.sh (Node version handling)
#
#  Uses a fake `node` (reports an old version) and a fake nvm that puts a newer fake `node`
#  first on PATH, so nothing real is installed.
# ============================================================

_SELF_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")")" && pwd)"
source "$_SELF_DIR/test-helpers.sh"

START="$PROJECT_DIR/hub/start.sh"

make_node() {  # make_node <dir> <version>
  mkdir -p "$1"
  printf '#!/bin/sh\n[ "$1" = "-v" ] && echo "%s" && exit 0\nexit 0\n' "$2" > "$1/node"
  chmod +x "$1/node"
}

OLD="$TEST_DIR/old"; NEW="$TEST_DIR/new"
make_node "$OLD" v20.11.0
make_node "$NEW" v24.1.0
SYS_PATH="/usr/bin:/bin"

# fake nvm: `nvm install` puts the new node first on PATH
mkdir -p "$TEST_DIR/nvm"
cat > "$TEST_DIR/nvm/nvm.sh" <<NVM
nvm() { [ "\$1" = "install" ] && export PATH="$NEW:\$PATH"; return 0; }
NVM

describe "hub/start.sh"

it "starts straight away when Node is new enough"
  output=$(PATH="$NEW:$SYS_PATH" HUB_DRY_RUN=1 bash "$START" 2>&1)
  assert_contains "$output" "Starting the hub with node v24.1.0"
  assert_not_contains "$output" "too old"

it "switches with nvm when Node is too old"
  output=$(PATH="$OLD:$SYS_PATH" NVM_DIR="$TEST_DIR/nvm" HUB_DRY_RUN=1 bash "$START" 2>&1)
  assert_contains "$output" "v20.11.0 is too old"
  assert_contains "$output" "Starting the hub with node v24.1.0"

it "works even when npm sets npm_config_prefix (nvm would refuse it)"
  mkdir -p "$TEST_DIR/nvm-strict"
  cat > "$TEST_DIR/nvm-strict/nvm.sh" <<NVM
if [ -n "\${npm_config_prefix:-}" ]; then echo "nvm refuses: npm_config_prefix is set"; fi
nvm() { [ "\$1" = "install" ] && export PATH="$NEW:\$PATH"; return 0; }
NVM
  output=$(npm_config_prefix=/x PATH="$OLD:$SYS_PATH" NVM_DIR="$TEST_DIR/nvm-strict" HUB_DRY_RUN=1 bash "$START" 2>&1)
  assert_not_contains "$output" "nvm refuses"
  assert_contains "$output" "Starting the hub with node v24.1.0"

it "explains what to do when nvm is missing"
  output=$(PATH="$OLD:$SYS_PATH" NVM_DIR="$TEST_DIR/no-nvm" HUB_DRY_RUN=1 bash "$START" 2>&1); code=$?
  assert_contains "$output" "nvm not found"
  assert_eq "1" "$code"

print_summary
