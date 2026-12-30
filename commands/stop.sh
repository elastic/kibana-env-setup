# ============================================================
#  stop.sh
#  stop: stop ES and Kibana of one or all sessions to free memory, and the worktree's Synthetics
#  Fleet Server / Agent containers if they run. The tmux sessions, worktrees, ES data and the
#  containers stay; restart brings the servers back (run-data synthetics the containers).
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

# Worktree folder of a running session: main and feat from the config/state, others from the
# servers pane's folder, falling back to WORKTREE_BASE/<name>.
session_dir() {
  local session="$1" dir
  case "$session" in
    kibana-main) echo "$KIBANA_MAIN_DIR"; return ;;
    kibana-feat)
      if [[ -f "$STATE_FILE" ]]; then
        source "$STATE_FILE"
        echo "$FEAT_DIR"
        return
      fi ;;
  esac
  dir=$(tmux display-message -p -t "${session}:servers.0" '#{pane_current_path}' 2>/dev/null)
  if [[ -n "$dir" && -f "$dir/config/kibana.dev.yml" ]]; then
    echo "$dir"
  else
    echo "$WORKTREE_BASE/${session#kibana-}"
  fi
}

# The running kibana-* session whose worktree is the folder $1 (empty when there is none).
# restart and stop accept a folder, which is how the data hub names a worktree.
session_for_dir() {
  local want="${1%/}" s
  for s in $(tmux list-sessions -F '#S' 2>/dev/null | grep '^kibana-'); do
    if [[ "$(session_dir "$s")" == "$want" ]]; then
      echo "$s"
      return 0
    fi
  done
  return 0
}

cmd_stop() {
  local target="${1:-all}" sessions s dir yml stopped=0 already=0
  local kibana_port es_port is_remote

  case "$target" in
    all)  sessions=$(tmux list-sessions -F '#S' 2>/dev/null | grep '^kibana-') ;;
    main) sessions="kibana-main" ;;
    feat) sessions="kibana-feat" ;;
    /*)
      sessions=$(session_for_dir "$target")
      if [[ -z "$sessions" ]]; then
        echo "${RED}Error:${NC} No tmux session runs the worktree $target."
        echo "  Create one with ${GREEN}${DEV_START_CMD:-./dev-start.sh} new <branch>${NC} or see ${GREEN}${DEV_START_CMD:-./dev-start.sh} list${NC}."
        return 1
      fi
      ;;
    *)    sessions=$(branch_to_session "$target") ;;
  esac

  if [[ -z "$sessions" ]]; then
    echo "${YELLOW}↩${NC} No Kibana sessions are running."
    return 0
  fi

  for s in $(printf '%s\n' "$sessions"); do
    if ! tmux has-session -t "$s" 2>/dev/null; then
      echo "${YELLOW}⚠${NC} Session $s is not running. See ${GREEN}${DEV_START_CMD:-./dev-start.sh} list${NC}."
      continue
    fi
    dir=$(session_dir "$s")
    yml="$dir/config/kibana.dev.yml"
    if [[ ! -f "$yml" ]]; then
      echo "${YELLOW}⚠${NC} $s: no kibana.dev.yml in $dir, skipped."
      continue
    fi
    read_session_ports "$yml"
    if session_servers_idle "$s" "$kibana_port" "$es_port"; then
      echo "${YELLOW}↩${NC} $s: already stopped."
      stop_fleet_containers "$dir"
      already=$((already + 1))
      continue
    fi
    echo ""
    echo "${BOLD}Stopping $s${NC}"
    stop_session_servers "$s" "$dir" "$kibana_port" "$es_port" "$is_remote"
    stop_fleet_containers "$dir"
    stopped=$((stopped + 1))
  done

  echo ""
  echo "${GREEN}✓${NC} Stopped $stopped session(s)$([[ $already -gt 0 ]] && echo ", $already already stopped")."
  if [[ $stopped -gt 0 ]]; then
    echo "  The tmux sessions, worktrees and data stay. Start again with ${GREEN}${DEV_START_CMD:-./dev-start.sh} restart <main|feat|branch>${NC}"
    echo "  (or plain ${GREEN}${DEV_START_CMD:-./dev-start.sh}${NC} for kibana-feat)."
  fi
}
