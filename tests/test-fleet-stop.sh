#!/usr/bin/env bash
# ============================================================
#  test-fleet-stop.sh — tests for stop_fleet_containers
#
#  docker is stubbed: the tests check which containers get stopped. Only this worktree's
#  (by Kibana port) may be touched, and nothing is removed.
# ============================================================

_SELF_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")")" && pwd)"
source "$_SELF_DIR/test-helpers.sh"

RED=''; GREEN=''; YELLOW=''; BLUE=''; BOLD=''; NC=''
RUN_DATA="run-data"

DIR="$TEST_DIR/wt"
mkdir -p "$DIR/config"
printf 'server:\n  port: 5607\n' > "$DIR/config/kibana.dev.yml"

RUNNING="fleet-server-5607 elastic-agent-5607 elastic-agent-team-a-5607 fleet-server-5605 elastic-agent-15607 es01 minikube"
DOCKER_LOG="$TEST_DIR/docker.log"
docker() {
  case "$1" in
    ps)   printf '%s\n' $RUNNING ;;
    stop) shift; echo "stop $*" >> "$DOCKER_LOG" ;;
    *)    echo "$*" >> "$DOCKER_LOG" ;;
  esac
}

load_fn stop_fleet_containers

describe "stop_fleet_containers"

it "stops this worktree's Fleet Server, Agent and per-space agent"
  : > "$DOCKER_LOG"
  stop_fleet_containers "$DIR" >/dev/null 2>&1
  assert_eq "stop fleet-server-5607 elastic-agent-5607 elastic-agent-team-a-5607" "$(cat "$DOCKER_LOG")"

it "leaves other worktrees, serverless ES and unrelated containers alone"
  assert_not_contains "$(cat "$DOCKER_LOG")" "5605"
  it "does not touch es01 or minikube"
  assert_not_contains "$(cat "$DOCKER_LOG")" "es01"

it "never removes anything"
  assert_not_contains "$(cat "$DOCKER_LOG")" "rm"

it "says they were kept and how to start them again"
  output=$(stop_fleet_containers "$DIR" 2>&1)
  assert_contains "$output" "kept, not removed"
  it "names the start command"
  assert_contains "$output" "run-data synthetics"

it "prints nothing and stops nothing when none run"
  : > "$DOCKER_LOG"; RUNNING="es01"
  output=$(stop_fleet_containers "$DIR" 2>&1)
  assert_eq "" "$output"
  it "calls no docker stop"
  assert_eq "" "$(cat "$DOCKER_LOG")"

it "does nothing without a Kibana port in the config"
  RUNNING="fleet-server-5607"; : > "$DOCKER_LOG"
  mkdir -p "$TEST_DIR/empty/config"; : > "$TEST_DIR/empty/config/kibana.dev.yml"
  stop_fleet_containers "$TEST_DIR/empty" >/dev/null 2>&1
  assert_eq "" "$(cat "$DOCKER_LOG")"

print_summary
