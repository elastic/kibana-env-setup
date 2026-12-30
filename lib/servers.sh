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

# Type kbn-start into the left pane of a session whose servers are stopped (the pane sits at a
# shell prompt). Used by restart (after stopping) and by kdev/main (idle session, nothing to stop).
# $1 session  $2 Kibana port  $3 ES port  $4 host  $5 data folder  $6 no_watch (true|false)
launch_session_servers() {
  local session="$1" kibana_port="$2" es_port="$3" host="$4" data_folder="$5" no_watch="${6:-false}"

  # Clear the pane so a later look at it only sees this start, not an old error.
  tmux send-keys -t "${session}:servers.0" C-l
  sleep 1
  tmux clear-history -t "${session}:servers.0" 2>/dev/null

  echo "${BLUE}→${NC} Launching kbn-start..."
  local kbn_start_cmd="$KBN_START $data_folder --kibana-port $kibana_port --es-port $es_port --host $host"
  if [[ "$no_watch" == true ]]; then
    kbn_start_cmd="KBN_EXTRA_ARGS=\"${KBN_EXTRA_ARGS} --no-watch\" $kbn_start_cmd"
    echo "${YELLOW}ℹ${NC}  Using --no-watch for this start only (file watcher disabled)"
  fi
  # SERVERLESS_TAKEOVER is passed through: the pane shell doesn't inherit this script's env
  [[ "${SERVERLESS_TAKEOVER:-false}" == true ]] && kbn_start_cmd="SERVERLESS_TAKEOVER=true $kbn_start_cmd"
  tmux send-keys -t "${session}:servers.0" "$kbn_start_cmd" Enter
}

# After launch_session_servers: attach so the person sees the startup live, or, when not
# attaching, check the first seconds for an error.
# $1 session  $2 target as typed by the user  $3 attach (true|false)
finish_session_launch() {
  local session="$1" target="$2" attach="${3:-false}"
  # tmux cannot attach from a script or a pipe, so attaching needs a terminal.
  if [[ "$attach" == true ]] && have_terminal; then
    tmux_attach "$session"
  else
    watch_session_launch "$session" "$target"
  fi
}

# Watch the first seconds of a launch. kbn-start reports problems as "Error: ..." lines (Docker
# not running, wrong Node, ...). Show them here instead of leaving the reason in a pane nobody
# opened. Returns 1 when an error was found.
# $1 session  $2 target as typed by the user (for the retry command)
watch_session_launch() {
  local session="$1" target="$2" waited=0 errors=""
  while (( waited < 10 )); do
    sleep 2
    waited=$((waited + 2))
    errors=$(tmux capture-pane -p -t "${session}:servers.0" 2>/dev/null | grep -E '^Error:' | head -3)
    [[ -n "$errors" ]] && break
  done
  if [[ -n "$errors" ]]; then
    echo ""
    echo "${RED}✗${NC} Kibana did not start. The session says:"
    echo "$errors" | sed 's/^/    /'
    echo "  Fix that, then run ${GREEN}${DEV_START_CMD:-./dev-start.sh} restart $target${NC} again."
    return 1
  fi
}

have_terminal() { [[ -t 0 && -t 1 ]]; }

# Stop ES and Kibana of one session and leave both server panes at a clean shell prompt.
# $1 session  $2 worktree dir  $3 Kibana port  $4 ES port  $5 is_remote (true|false)
stop_session_servers() {
  local session="$1" dir="$2" kibana_port="$3" es_port="$4" is_remote="$5"

  # ── Stop everything: kill processes by port, then ensure clean panes ──

  # Kill Kibana process by port (pane 1)
  echo "${BLUE}→${NC} Stopping Kibana (port $kibana_port)..."
  if lsof -ti :${kibana_port} -sTCP:LISTEN &>/dev/null; then
    lsof -ti :${kibana_port} -sTCP:LISTEN | xargs kill 2>/dev/null || true
    local wait_count=0
    while lsof -ti :${kibana_port} -sTCP:LISTEN &>/dev/null && [[ $wait_count -lt 15 ]]; do
      sleep 2
      wait_count=$((wait_count + 1))
    done
    # Force-kill if still hanging
    if lsof -ti :${kibana_port} -sTCP:LISTEN &>/dev/null; then
      echo "${YELLOW}⚠${NC} Kibana didn't exit cleanly, force-killing..."
      lsof -ti :${kibana_port} -sTCP:LISTEN | xargs kill -9 2>/dev/null || true
      sleep 1
    fi
  fi

  # Serverless ES = Docker containers. Ctrl-C lets `es serverless` stop them cleanly;
  # then remove any leftovers. Never lsof-kill the port (that's Docker's proxy).
  if [[ -n "$(get_serverless_type "$dir")" ]]; then
    echo "${BLUE}→${NC} Stopping serverless ES (Docker)..."
    tmux send-keys -t "${session}:servers.0" C-c
    sleep 5
    remove_serverless_es_containers "$es_port"   # only if this session owns the cluster
  # Kill ES process by port (pane 0) — local only
  elif [[ "$is_remote" != true ]]; then
    echo "${BLUE}→${NC} Stopping ES (port $es_port)..."
    if lsof -ti :${es_port} -sTCP:LISTEN &>/dev/null; then
      lsof -ti :${es_port} -sTCP:LISTEN | xargs kill 2>/dev/null || true
      local wait_count=0
      while lsof -ti :${es_port} -sTCP:LISTEN &>/dev/null && [[ $wait_count -lt 10 ]]; do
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
