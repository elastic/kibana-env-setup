# ============================================================
#  restart.sh
#  restart: stop and start ES and Kibana of one session.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

cmd_restart() {
  local no_watch=false
  local attach=true
  local target=""

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --no-watch) no_watch=true; shift ;;
      --no-attach) attach=false; shift ;;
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
    echo "  Usage: ${GREEN}${DEV_START_CMD:-./dev-start.sh} restart main|feat|<branch> [--no-watch]${NC}"
    echo ""
    echo "  Examples:"
    echo "    ${GREEN}${DEV_START_CMD:-./dev-start.sh} restart feat${NC}"
    echo "    ${GREEN}${DEV_START_CMD:-./dev-start.sh} restart feat --no-watch${NC}   # skip file watcher (QA / FSEvents workaround)"
    echo "    ${GREEN}${DEV_START_CMD:-./dev-start.sh} restart main${NC}"
    echo "    ${GREEN}${DEV_START_CMD:-./dev-start.sh} restart slo-crash${NC}"
    return 1
  fi

  # A worktree folder (what the data hub passes): find its session, then go on as if the
  # session had been named, so main and feat keep their own hosts and data folders.
  local given_dir=""
  if [[ "$target" == /* ]]; then
    local found
    given_dir="${target%/}"
    found=$(session_for_dir "$target")
    if [[ -z "$found" ]]; then
      echo "${RED}Error:${NC} No tmux session runs the worktree $target."
      echo "  Create one with ${GREEN}${DEV_START_CMD:-./dev-start.sh} new <branch>${NC} or see ${GREEN}${DEV_START_CMD:-./dev-start.sh} list${NC}."
      return 1
    fi
    case "$found" in
      kibana-main) target="main" ;;
      kibana-feat) target="feat" ;;
      *)           target="${found#kibana-}" ;;
    esac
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
        echo "${RED}Error:${NC} No feat state found. Run ${GREEN}${DEV_START_CMD:-./dev-start.sh} switch <branch>${NC} first."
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
  [[ -n "$given_dir" ]] && dir="$given_dir"

  # Verify the session exists
  if ! tmux has-session -t "$session" 2>/dev/null; then
    echo "${RED}Error:${NC} Session '$session' is not running."
    echo "  Check active sessions with: ${GREEN}${DEV_START_CMD:-./dev-start.sh} list${NC}"
    return 1
  fi

  # Read ports and detect local vs remote from existing config
  local yml="$dir/config/kibana.dev.yml"
  if [[ ! -f "$yml" ]]; then
    echo "${RED}Error:${NC} No kibana.dev.yml found at $dir/config/"
    return 1
  fi

  local kibana_port es_port host data_folder is_remote
  read_session_ports "$yml"

  # Determine host and data folder based on session type
  case "$target" in
    main) host="$MAIN_HOST"; data_folder="$MAIN_DATA_FOLDER" ;;
    feat)
      host="$FEAT_HOST"
      data_folder=$(echo "$FEAT_BRANCH" | sed 's|.*/||')
      ;;
    *)
      host="localhost"
      # A worktree folder given by path keeps its own name (dots and --name folders included); the
      # session name has lost them.
      if [[ -n "$given_dir" ]]; then
        data_folder=$(basename "$given_dir")
      else
        data_folder=$(echo "$target" | sed 's|.*/||')
      fi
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

  # Fail early, before anything is stopped, when serverless ES cannot start.
  require_docker_for_session "$dir" || return 1

  stop_session_servers "$session" "$dir" "$kibana_port" "$es_port" "$is_remote"

  launch_session_servers "$session" "$kibana_port" "$es_port" "$host" "$data_folder" "$no_watch"

  echo ""
  echo "${GREEN}✓${NC} Restart initiated for ${BOLD}$session${NC}"
  if [[ "$is_remote" == true ]]; then
    echo "   Kibana  → http://localhost:${kibana_port}  (remote ES)"
  else
    echo "   Kibana  → http://localhost:${kibana_port}"
    echo "   ES      → http://localhost:${es_port}"
  fi
  echo ""
  finish_session_launch "$session" "$target" "$attach"
}
