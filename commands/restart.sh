# ============================================================
#  restart.sh
#  restart: stop and start ES and Kibana of one session.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

cmd_restart() {
  local no_watch=false
  local target=""

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --no-watch) no_watch=true; shift ;;
      *)
        if [[ -z "$target" ]]; then
          target="$1"
        else
          echo "${RED}Error:${NC} Unexpected argument: $1"
          return 1
        fi
        shift
        ;;
    esac
  done

  if [[ -z "$target" ]]; then
    echo "${RED}Error:${NC} Please specify which session to restart."
    echo ""
    echo "  Usage: ${GREEN}./dev-start.sh restart main|feat|<branch> [--no-watch]${NC}"
    echo ""
    echo "  Examples:"
    echo "    ${GREEN}./dev-start.sh restart feat${NC}"
    echo "    ${GREEN}./dev-start.sh restart feat --no-watch${NC}   # skip file watcher (QA / FSEvents workaround)"
    echo "    ${GREEN}./dev-start.sh restart main${NC}"
    echo "    ${GREEN}./dev-start.sh restart slo-crash${NC}"
    return 1
  fi

  # Resolve target → session name + directory
  local session="" dir=""
  case "$target" in
    main)
      session="kibana-main"
      dir="$KIBANA_MAIN_DIR"
      ;;
    feat)
      session="kibana-feat"
      if [[ -f "$STATE_FILE" ]]; then
        source "$STATE_FILE"
        dir="$FEAT_DIR"
      else
        echo "${RED}Error:${NC} No feat state found. Run ${GREEN}./dev-start.sh switch <branch>${NC} first."
        return 1
      fi
      ;;
    *)
      session=$(branch_to_session "$target")
      local short_name
      short_name=$(echo "$target" | sed 's|.*/||')
      dir="$WORKTREE_BASE/$short_name"
      ;;
  esac

  # Verify the session exists
  if ! tmux has-session -t "$session" 2>/dev/null; then
    echo "${RED}Error:${NC} Session '$session' is not running."
    echo "  Check active sessions with: ${GREEN}./dev-start.sh list${NC}"
    return 1
  fi

  # Read ports and detect local vs remote from existing config
  local yml="$dir/config/kibana.dev.yml"
  if [[ ! -f "$yml" ]]; then
    echo "${RED}Error:${NC} No kibana.dev.yml found at $dir/config/"
    return 1
  fi

  local kibana_port es_port host data_folder is_remote
  kibana_port=$(grep -E "^ *port:" "$yml" 2>/dev/null | head -1 | awk '{print $2}')
  es_port=$(grep -E "^ *- \"?https?://localhost:" "$yml" 2>/dev/null | head -1 | sed 's|.*://localhost:||' | tr -d ' "')
  is_remote=false

  if [[ -z "$es_port" ]]; then
    is_remote=true
    es_port="9200"  # placeholder — kbn-start.sh detects remote ES from kibana.dev.yml and skips local ES
  fi

  # Determine host and data folder based on session type
  case "$target" in
    main) host="$MAIN_HOST"; data_folder="$MAIN_DATA_FOLDER" ;;
    feat)
      host="$FEAT_HOST"
      data_folder=$(echo "$FEAT_BRANCH" | sed 's|.*/||')
      ;;
    *)
      host="localhost"
      data_folder=$(echo "$target" | sed 's|.*/||')
      ;;
  esac

  echo ""
  echo "${BOLD}Restarting $session${NC}"

  # Verify the servers window has 2 panes — if not, rebuild the session from scratch
  local pane_count
  pane_count=$(tmux list-panes -t "${session}:servers" 2>/dev/null | wc -l | tr -d ' ')
  if [[ "$pane_count" -ne 2 ]]; then
    echo "${YELLOW}⚠${NC} servers window has $pane_count pane(s) instead of 2 — rebuilding session..."
    tmux kill-session -t "$session"

    # Recreate the session with the full layout
    tmux new-session -d -s "$session" -c "$dir"
    build_kibana_session "$session" "$dir" \
      "$kibana_port" "$es_port" "$host" "$data_folder"

    echo ""
    echo "${GREEN}✓${NC} Session ${BOLD}$session${NC} rebuilt from scratch."
    if [[ "$is_remote" == true ]]; then
      echo "   Kibana  → http://localhost:${kibana_port}  (remote ES)"
    else
      echo "   Kibana  → http://localhost:${kibana_port}"
      echo "   ES      → http://localhost:${es_port}"
    fi
    echo ""
    return
  fi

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

  # Re-launch kbn-start in the left pane
  echo "${BLUE}→${NC} Re-launching kbn-start..."
  local kbn_start_cmd="$KBN_START $data_folder --kibana-port $kibana_port --es-port ${es_port} --host $host"
  if [[ "$no_watch" == true ]]; then
    kbn_start_cmd="KBN_EXTRA_ARGS=\"${KBN_EXTRA_ARGS} --no-watch\" $kbn_start_cmd"
    echo "${YELLOW}ℹ${NC}  Using --no-watch for this restart only (file watcher disabled)"
  fi
  tmux send-keys -t "${session}:servers.0" \
    "$kbn_start_cmd" \
    Enter

  echo ""
  echo "${GREEN}✓${NC} Restart initiated for ${BOLD}$session${NC}"
  if [[ "$is_remote" == true ]]; then
    echo "   Kibana  → http://localhost:${kibana_port}  (remote ES)"
  else
    echo "   Kibana  → http://localhost:${kibana_port}"
    echo "   ES      → http://localhost:${es_port}"
  fi
  echo ""
}
