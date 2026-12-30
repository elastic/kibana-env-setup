# ============================================================
#  sync.sh
#  sync: regenerate kibana.dev.yml from the template.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

cmd_sync() {
  local target="all" force_remote=false force_local=false

  # Parse arguments: target and optional --remote / --local flags
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --remote) force_remote=true; shift ;;
      --local)  force_local=true; shift ;;
      *)        target="$1"; shift ;;
    esac
  done

  if [[ "$force_remote" == true && "$force_local" == true ]]; then
    echo "${RED}Error:${NC} Cannot use both --remote and --local."
    return 1
  fi

  echo ""
  echo "${BOLD}Syncing kibana.dev.yml from template${NC}"
  if [[ "$force_remote" == true ]]; then
    echo "  (forced remote ES mode)"
  elif [[ "$force_local" == true ]]; then
    echo "  (forced local ES mode)"
  fi
  echo ""

  local synced=0

  # Helper: sync a single worktree
  sync_one() {
    local label="$1" dir="$2" kibana_port="$3" es_port="$4"

    if [[ ! -d "$dir" ]]; then
      echo "  ${YELLOW}⚠${NC} $label — directory not found: $dir"
      return
    fi

    local yml="$dir/config/kibana.dev.yml"
    local use_remote=false

    # Serverless worktrees keep their minimal config (the stateful template would break them)
    local sl_type
    sl_type=$(get_serverless_type "$dir")
    if [[ -n "$sl_type" && "$force_remote" != true && "$force_local" != true ]]; then
      generate_serverless_kibana_dev_yml "$dir" "$kibana_port" "$es_port" "$sl_type"
      synced=$((synced + 1))
      return
    fi

    if [[ "$force_remote" == true ]]; then
      use_remote=true
    elif [[ "$force_local" == true ]]; then
      use_remote=false
    elif [[ -f "$yml" ]] && grep -q "Remote ES" "$yml" 2>/dev/null; then
      use_remote=true
    fi

    if [[ "$use_remote" == true ]]; then
      generate_remote_kibana_dev_yml "$dir" "$kibana_port"
    else
      generate_kibana_dev_yml "$dir" "$kibana_port" "$es_port"
    fi
    synced=$((synced + 1))
  }

  case "$target" in
    main)
      sync_one "kibana-main" "$KIBANA_MAIN_DIR" "$MAIN_KIBANA_PORT" "$MAIN_ES_PORT"
      ;;
    feat)
      if [[ -f "$STATE_FILE" ]]; then
        source "$STATE_FILE"
        sync_one "kibana-feat ($FEAT_BRANCH)" "$FEAT_DIR" "$FEAT_KIBANA_PORT" "$FEAT_ES_PORT"
      else
        echo "${RED}Error:${NC} No feat state found. Run ${GREEN}${DEV_START_CMD:-./dev-start.sh} switch <branch>${NC} first."
        return 1
      fi
      ;;
    all)
      # kibana-main
      sync_one "kibana-main" "$KIBANA_MAIN_DIR" "$MAIN_KIBANA_PORT" "$MAIN_ES_PORT"

      # kibana-feat
      if [[ -f "$STATE_FILE" ]]; then
        source "$STATE_FILE"
        sync_one "kibana-feat ($FEAT_BRANCH)" "$FEAT_DIR" "$FEAT_KIBANA_PORT" "$FEAT_ES_PORT"
      fi

      # Hotfix sessions — only those with an active tmux session
      local wt_name session_name
      for yml in "$WORKTREE_BASE"/*/config/kibana.dev.yml; do
        [[ -f "$yml" ]] || continue
        wt_name=$(echo "$yml" | sed "s|$WORKTREE_BASE/||" | sed 's|/config/kibana.dev.yml||')
        [[ -n "${FEAT_DIR:-}" && "$WORKTREE_BASE/$wt_name" == "$FEAT_DIR" ]] && continue
        session_name=$(echo "kibana-$wt_name" | tr '.' '-')
        tmux has-session -t "$session_name" 2>/dev/null || continue
        local wt_port wt_es_port
        wt_port=$(grep -E "^ *port:" "$yml" 2>/dev/null | head -1 | awk '{print $2}')
        wt_es_port=$(grep -E "^ *- \"?https?://localhost:" "$yml" 2>/dev/null | head -1 | sed 's|.*://localhost:||' | tr -d ' "')
        sync_one "$session_name" "$WORKTREE_BASE/$wt_name" "${wt_port}" "${wt_es_port}"
      done
      ;;
    *)
      # Treat as branch name
      local short_name wt_dir
      short_name=$(echo "$target" | sed 's|.*/||')
      wt_dir="$WORKTREE_BASE/$short_name"
      if [[ -f "$wt_dir/config/kibana.dev.yml" ]]; then
        local wt_port wt_es_port
        wt_port=$(grep -E "^ *port:" "$wt_dir/config/kibana.dev.yml" 2>/dev/null | head -1 | awk '{print $2}')
        wt_es_port=$(grep -E "^ *- \"?https?://localhost:" "$wt_dir/config/kibana.dev.yml" 2>/dev/null | head -1 | sed 's|.*://localhost:||' | tr -d ' "')
        sync_one "kibana-$short_name" "$wt_dir" "${wt_port}" "${wt_es_port}"
      elif [[ -d "$wt_dir" ]]; then
        # Worktree exists but has no kibana.dev.yml (e.g. created outside `new`) —
        # assign fresh free ports and generate it so it shows up in list/status.
        local new_ports new_k new_es
        echo "${BLUE}→${NC} No kibana.dev.yml for $short_name — generating with fresh ports..."
        new_ports=$(find_free_ports)
        new_k=$(echo "$new_ports" | awk '{print $1}')
        new_es=$(echo "$new_ports" | awk '{print $2}')
        sync_one "kibana-$short_name" "$wt_dir" "$new_k" "$new_es"
      else
        echo "${RED}Error:${NC} No worktree found at $wt_dir"
        return 1
      fi
      ;;
  esac

  if [[ $synced -gt 0 ]]; then
    echo ""
    echo "${GREEN}✓${NC} Synced $synced session(s). Run ${GREEN}${DEV_START_CMD:-./dev-start.sh} restart <session>${NC} to apply."
  fi
  echo ""
}
