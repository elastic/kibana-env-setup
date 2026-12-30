# ============================================================
#  tmux.sh
#  tmux helpers: session names, attaching, building the window layout of a session, recovering orphaned sessions.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

branch_to_session() {
  echo "kibana-$(echo "$1" | sed 's|.*/||' | tr '/' '-' | tr '.' '-')"
}

tmux_attach() {
  # Use switch-client when already inside tmux, attach-session otherwise.
  local session="$1"
  if [[ -n "$TMUX" ]]; then
    tmux switch-client -t "$session"
  else
    tmux attach-session -t "$session"
  fi
}

# True when a session exists but nothing runs in its servers window: the left pane sits at a
# shell prompt and neither the Kibana nor the ES port is in use (e.g. after Ctrl-C).
session_servers_idle() {
  local session="$1" kibana_port="$2" es_port="$3" cmd
  cmd=$(tmux display-message -p -t "${session}:servers.0" '#{pane_current_command}' 2>/dev/null)
  case "$cmd" in zsh|-zsh|bash|-bash|sh|fish) ;; *) return 1 ;; esac
  port_in_use "$kibana_port" && return 1
  port_in_use "$es_port" && return 1
  return 0
}

setup_servers_window() {
  local session="$1" dir="$2" kibana_port="$3" es_port="$4" host="$5" data_folder="$6"

  tmux send-keys -t "${session}:servers" "cd $dir" Enter
  tmux split-window -h -c "$dir" -t "${session}:servers"
  tmux send-keys -t "${session}:servers" "cd $dir" Enter
  tmux select-pane -t "${session}:servers.0"
  # SERVERLESS_TAKEOVER is passed through: the pane shell doesn't inherit this script's env
  local takeover_env=""
  [[ "${SERVERLESS_TAKEOVER:-false}" == true ]] && takeover_env="SERVERLESS_TAKEOVER=true "
  tmux send-keys -t "${session}:servers.0" \
    "${takeover_env}$KBN_START $data_folder --kibana-port $kibana_port --es-port $es_port --host $host" \
    Enter
}

# Full session: all 6 windows
build_kibana_session() {
  local session="$1" dir="$2" kibana_port="$3" es_port="$4" host="$5" data_folder="$6"

  # 0: servers
  tmux rename-window -t "${session}:0" "servers"
  setup_servers_window "$session" "$dir" "$kibana_port" "$es_port" "$host" "$data_folder"

  # 1: scripts
  tmux new-window -t "$session" -n "scripts" -c "$dir"
  tmux split-window -h -c "$dir" -t "${session}:scripts"
  tmux split-window -h -c "$dir" -t "${session}:scripts.1"
  # left pane — synthetics private location (with session-specific ports)
  tmux send-keys -t "${session}:scripts.0" "$RUN_DATA synthetics"
  # middle pane — SLO data ingestion (data_forge with session-specific ports)
  tmux send-keys -t "${session}:scripts.1" "$RUN_DATA slo"
  # right pane — APM data (synthtrace simple_trace --live with session-specific ports)
  tmux send-keys -t "${session}:scripts.2" "$RUN_DATA apm"
  tmux select-pane -t "${session}:scripts.0"

  # 2: git
  tmux new-window -t "$session" -n "git" -c "$dir"
  tmux send-keys -t "${session}:git" "cd $dir && git status" Enter

  # 3: editor (vim, single pane)
  tmux new-window -t "$session" -n "editor" -c "$dir"
  tmux send-keys -t "${session}:editor" "cd $dir" Enter

  # 4: checks [top-left: eslint | top-right: type check | bottom: jest]
  tmux new-window -t "$session" -n "checks" -c "$dir"
  tmux split-window -v -c "$dir" -t "${session}:checks"          # pane 1: bottom (jest)
  tmux split-window -h -c "$dir" -t "${session}:checks.0"        # pane 2: top-right (type check)
  tmux send-keys -t "${session}:checks.0" "$RUN_CHECKS lint"
  tmux send-keys -t "${session}:checks.2" "$RUN_CHECKS typecheck"
  tmux send-keys -t "${session}:checks.1" "$RUN_CHECKS jest"
  tmux select-pane -t "${session}:checks.0"

  # 5: ftr [left: ftr server | right: ftr runner]
  tmux new-window -t "$session" -n "ftr" -c "$dir"
  tmux split-window -h -c "$dir" -t "${session}:ftr"
  local pm
  pm=$(detect_pkg_manager "$dir")
  tmux send-keys -t "${session}:ftr.0" "export NVM_DIR=\"\$HOME/.nvm\" && [[ -s \"\$NVM_DIR/nvm.sh\" ]] && source \"\$NVM_DIR/nvm.sh\" && nvm use && $pm test:ftr:server"
  tmux send-keys -t "${session}:ftr.1" "export NVM_DIR=\"\$HOME/.nvm\" && [[ -s \"\$NVM_DIR/nvm.sh\" ]] && source \"\$NVM_DIR/nvm.sh\" && nvm use && $pm test:ftr:runner"
  tmux select-pane -t "${session}:ftr.0"

  tmux select-window -t "${session}:servers"
}

# Lightweight session: 4 windows
build_lightweight_session() {
  local session="$1" dir="$2" kibana_port="$3" es_port="$4" host="$5" data_folder="$6"

  # 0: servers
  tmux rename-window -t "${session}:0" "servers"
  setup_servers_window "$session" "$dir" "$kibana_port" "$es_port" "$host" "$data_folder"

  # 1: scripts
  tmux new-window -t "$session" -n "scripts" -c "$dir"
  tmux split-window -h -c "$dir" -t "${session}:scripts"
  tmux split-window -h -c "$dir" -t "${session}:scripts.1"
  # left pane — synthetics private location (with session-specific ports)
  tmux send-keys -t "${session}:scripts.0" "$RUN_DATA synthetics"
  # middle pane — SLO data ingestion (data_forge with session-specific ports)
  tmux send-keys -t "${session}:scripts.1" "$RUN_DATA slo"
  # right pane — APM data (synthtrace simple_trace --live with session-specific ports)
  tmux send-keys -t "${session}:scripts.2" "$RUN_DATA apm"
  tmux select-pane -t "${session}:scripts.0"

  # 2: git
  tmux new-window -t "$session" -n "git" -c "$dir"
  tmux send-keys -t "${session}:git" "cd $dir && git status" Enter

  # 3: editor
  tmux new-window -t "$session" -n "editor" -c "$dir"
  tmux send-keys -t "${session}:editor" "cd $dir" Enter

  tmux select-window -t "${session}:servers"
}

recover_orphaned_sessions() {
  # Find worktrees that exist but have no matching tmux session, and recreate them.
  # Called by cmd_main (automatic) and cmd_recover (explicit).

  local active_sessions
  active_sessions=$(tmux list-sessions -F '#{session_name}' 2>/dev/null || true)

  # Load feat state to skip the current feat worktree (it's managed separately)
  local feat_dir=""
  if [[ -f "$STATE_FILE" ]]; then
    source "$STATE_FILE"
    feat_dir="${FEAT_DIR:-}"
  fi

  local recovered=0
  for wt_dir in "$WORKTREE_BASE"/*/; do
    [[ -d "$wt_dir" ]] || continue
    local wt_name
    wt_name=$(basename "$wt_dir")

    # Skip if this is the current feat worktree (managed by kibana-feat session)
    [[ "$WORKTREE_BASE/$wt_name" == "$feat_dir" ]] && continue

    # Skip "main" worktree — kibana-main uses KIBANA_MAIN_DIR, not a worktree
    [[ "$wt_name" == "main" ]] && continue

    # Derive session name the same way branch_to_session does
    local session_name
    session_name=$(echo "kibana-$wt_name" | tr '.' '-')

    # Skip if session already exists
    echo "$active_sessions" | grep -q "^${session_name}$" && continue

    # ── Orphaned worktree found — recover it ──
    echo "${BLUE}→${NC} Recovering session ${BOLD}$session_name${NC} from worktree $wt_name..."

    # Read ports from existing kibana.dev.yml, or assign fresh ones
    local kibana_port="" es_port="" use_remote=false
    if [[ -f "$wt_dir/config/kibana.dev.yml" ]]; then
      kibana_port=$(grep -E "^ *port:" "$wt_dir/config/kibana.dev.yml" 2>/dev/null | head -1 | awk '{print $2}')
      es_port=$(grep -E "^ *- \"?https?://localhost:" "$wt_dir/config/kibana.dev.yml" 2>/dev/null | head -1 | sed 's|.*://localhost:||' | tr -d ' "')
      # Detect remote ES config (generated with --remote flag)
      if grep -q "# Remote ES" "$wt_dir/config/kibana.dev.yml" 2>/dev/null; then
        use_remote=true
      fi
    fi

    # If ports weren't found (no config or remote ES), find free ones
    if [[ -z "$kibana_port" ]]; then
      local ports
      ports=$(find_free_ports)
      kibana_port=$(echo "$ports" | awk '{print $1}')
      es_port=$(echo "$ports" | awk '{print $2}')
    fi
    if [[ -z "$es_port" && "$use_remote" == false ]]; then
      local ports
      ports=$(find_free_ports)
      kibana_port=$(echo "$ports" | awk '{print $1}')
      es_port=$(echo "$ports" | awk '{print $2}')
    fi

    # Regenerate cursor MCP config
    generate_cursor_mcp_json "$wt_dir" "$kibana_port" "localhost"

    # Create session and build windows
    tmux new-session -d -s "$session_name" -c "$wt_dir"
    build_lightweight_session "$session_name" "$wt_dir" "$kibana_port" "${es_port:-0}" "localhost" "$wt_name"

    if [[ "$use_remote" == true ]]; then
      echo "${GREEN}✓${NC} Recovered: $session_name  Kibana :$kibana_port  (remote ES)"
    else
      echo "${GREEN}✓${NC} Recovered: $session_name  Kibana :$kibana_port  ES :$es_port"
    fi
    recovered=$((recovered + 1))
  done

  if [[ $recovered -gt 0 ]]; then
    echo ""
    echo "${GREEN}✓${NC} Recovered $recovered orphaned session(s)."
  fi
  # Store count so callers can check it (return codes are limited to 0-255)
  RECOVERED_COUNT=$recovered
}
