# ============================================================
#  servers.sh
#  ES + Kibana processes of a session: read its ports, stop them cleanly.
#  Shared by restart and stop. Only defines functions; sourced by dev-start.sh.
# ============================================================

# Read the Kibana and ES ports of a worktree from its kibana.dev.yml into the caller's
# kibana_port, es_port and is_remote variables (remote ES: no local ES port).
read_session_ports() {
  local yml="$1"
  kibana_port=$(grep -E "^ *port:" "$yml" 2>/dev/null | head -1 | awk '{print $2}')
  es_port=$(grep -E "^ *- \"?https?://localhost:" "$yml" 2>/dev/null | head -1 | sed 's|.*://localhost:||' | tr -d ' "')
  is_remote=false

  if [[ -z "$es_port" ]]; then
    is_remote=true
    es_port="9200"  # placeholder — kbn-start.sh detects remote ES from kibana.dev.yml and skips local ES
  fi
}

# Serverless ES runs in Docker. Check that Docker answers before anything is stopped or started,
# so a beginner sees the reason and the fix here, not buried in a tmux pane.
# $1 worktree dir. Returns 1 (after printing why) when Docker is needed and not running.
require_docker_for_session() {
  local dir="$1"
  [[ -z "$(get_serverless_type "$dir")" ]] && return 0
  if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
    echo "${RED}Error:${NC} Docker is not running, and serverless ES needs it."
    echo "  Start Rancher Desktop (or Docker Desktop), wait until it is ready, then run this command again."
    return 1
  fi
}

# After kbn-start was typed into a session's left pane, watch its first seconds. kbn-start
# reports problems as "Error: ..." lines (Docker not running, wrong Node, ...). Show them here
# instead of leaving the reason in a pane nobody opened. Always print how to follow the rest.
# $1 session  $2 target as typed by the user (for the attach hint)
watch_session_launch() {
  local session="$1" target="$2" waited=0 errors=""
  while (( waited < 20 )); do
    sleep 2
    waited=$((waited + 2))
    errors=$(tmux capture-pane -p -t "${session}:servers.0" 2>/dev/null | grep -E '^Error:' | head -3)
    [[ -n "$errors" ]] && break
  done
  if [[ -n "$errors" ]]; then
    echo ""
    echo "${RED}✗${NC} Kibana did not start. The session says:"
    echo "$errors" | sed 's/^/    /'
    echo "  Fix that, then run ${GREEN}./dev-start.sh restart $target${NC} again."
  else
    echo "  Starting up (the first start can take several minutes)."
  fi
  echo "  Follow it live: ${GREEN}./dev-start.sh attach $target${NC}  (press your tmux prefix, then d, to leave it running)"
}

# Stop ES and Kibana of one session and leave both server panes at a clean shell prompt.
# $1 session  $2 worktree dir  $3 Kibana port  $4 ES port  $5 is_remote (true|false)
stop_session_servers() {
  local session="$1" dir="$2" kibana_port="$3" es_port="$4" is_remote="$5"

  # ── Stop everything: kill processes by port, then ensure clean panes ──

  # Kill Kibana process by port (pane 1)
  echo "${BLUE}→${NC} Stopping Kibana (port $kibana_port)..."
  if lsof -ti :${kibana_port} &>/dev/null; then
    lsof -ti :${kibana_port} | xargs kill 2>/dev/null || true
    local wait_count=0
    while lsof -ti :${kibana_port} &>/dev/null && [[ $wait_count -lt 15 ]]; do
      sleep 2
      wait_count=$((wait_count + 1))
    done
    # Force-kill if still hanging
    if lsof -ti :${kibana_port} &>/dev/null; then
      echo "${YELLOW}⚠${NC} Kibana didn't exit cleanly, force-killing..."
      lsof -ti :${kibana_port} | xargs kill -9 2>/dev/null || true
      sleep 1
    fi
  fi

  # Serverless ES = Docker containers. Ctrl-C lets `es serverless` stop them cleanly;
  # then remove any leftovers. Never lsof-kill the port (that's Docker's proxy).
  if [[ -n "$(get_serverless_type "$dir")" ]]; then
    echo "${BLUE}→${NC} Stopping serverless ES (Docker)..."
    tmux send-keys -t "${session}:servers.0" C-c
    sleep 5
    remove_serverless_es_containers
  # Kill ES process by port (pane 0) — local only
  elif [[ "$is_remote" != true ]]; then
    echo "${BLUE}→${NC} Stopping ES (port $es_port)..."
    if lsof -ti :${es_port} &>/dev/null; then
      lsof -ti :${es_port} | xargs kill 2>/dev/null || true
      local wait_count=0
      while lsof -ti :${es_port} &>/dev/null && [[ $wait_count -lt 10 ]]; do
        sleep 2
        wait_count=$((wait_count + 1))
      done
    fi
  fi

  # Also kill the kbn-start tail/watcher if still running in pane 0
  tmux send-keys -t "${session}:servers.0" C-c
  sleep 1

  # Ensure both panes are at a clean shell prompt
  tmux send-keys -t "${session}:servers.0" C-c
  tmux send-keys -t "${session}:servers.1" C-c
  sleep 1
  tmux send-keys -t "${session}:servers.0" "" Enter
  tmux send-keys -t "${session}:servers.1" "" Enter
  sleep 1
}
