# ============================================================
#  status.sh
#  status: health check, pings ES and Kibana of every session.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

cmd_status() {
  echo ""
  echo "${BOLD}Health check:${NC}"
  echo ""

  local has_sessions=false

  # Helper: check a single session
  check_session() {
    local label="$1" yml="$2"
    has_sessions=true

    local kibana_port es_port es_host is_remote
    kibana_port=$(grep -E "^ *port:" "$yml" 2>/dev/null | head -1 | awk '{print $2}')

    # Detect local vs remote
    es_port=$(grep -E "^ *- \"?https?://localhost:" "$yml" 2>/dev/null | head -1 | sed 's|.*://localhost:||' | tr -d ' "')
    es_host=$(grep -E "^ *hosts: https?://" "$yml" 2>/dev/null | head -1 | awk '{print $2}' | tr -d '"')
    is_remote=false
    [[ -z "$es_port" ]] && is_remote=true

    # Check Kibana
    local kbn_status kbn_color
    local kbn_http
    kbn_http=$(curl -s -o /dev/null -w "%{http_code}" "http://localhost:${kibana_port}/api/status" --max-time 3 2>/dev/null)
    [[ -z "$kbn_http" ]] && kbn_http="000"
    if [[ "$kbn_http" == "200" ]]; then
      kbn_status="up" ; kbn_color="$GREEN"
    elif [[ "$kbn_http" == "000" ]]; then
      kbn_status="down" ; kbn_color="$RED"
    else
      kbn_status="starting" ; kbn_color="$YELLOW"
    fi

    # Check ES
    local es_status es_color es_display
    if [[ "$is_remote" == true ]]; then
      es_display="$es_host"
      local es_http
      es_http=$(curl -s -o /dev/null -w "%{http_code}" "$es_host" --max-time 5 2>/dev/null)
      [[ -z "$es_http" ]] && es_http="000"
      # Some Elastic Cloud deployments return 503 for unauthenticated requests.
      # Fall back to an authenticated request before declaring an error.
      if [[ "$es_http" != "200" && "$es_http" != "401" && "$es_http" != "000" ]]; then
        local auth_user auth_pass
        auth_user=$(grep -E "^ *username:" "$yml" 2>/dev/null | head -1 | awk '{print $2}' | tr -d '"' | tr -d ' ')
        auth_pass=$(grep -E "^ *password:" "$yml" 2>/dev/null | head -1 | awk '{print $2}' | tr -d '"' | tr -d ' ')
        if [[ -n "$auth_user" && -n "$auth_pass" ]]; then
          local auth_http
          auth_http=$(curl -s -o /dev/null -w "%{http_code}" -u "${auth_user}:${auth_pass}" "$es_host" --max-time 5 2>/dev/null)
          [[ "$auth_http" == "200" ]] && es_http="200"
        fi
      fi
      if [[ "$es_http" == "200" ]]; then
        es_status="up" ; es_color="$GREEN"
      elif [[ "$es_http" == "401" ]]; then
        # 401 means ES is reachable but needs auth — that's up
        es_status="up" ; es_color="$GREEN"
      elif [[ "$es_http" == "000" ]]; then
        es_status="unreachable" ; es_color="$RED"
      else
        es_status="error ($es_http)" ; es_color="$YELLOW"
      fi
    else
      es_display=":$es_port"
      local es_http
      # Serverless ES serves HTTPS with a dev certificate → use the URL scheme from the yml, skip cert check
      local es_scheme="http"
      grep -qE "^ *- \"?https://localhost:" "$yml" 2>/dev/null && es_scheme="https"
      es_http=$(curl -sk -o /dev/null -w "%{http_code}" "${es_scheme}://localhost:${es_port}/" --max-time 3 2>/dev/null)
      [[ -z "$es_http" ]] && es_http="000"
      if [[ "$es_http" == "200" || "$es_http" == "401" ]]; then
        es_status="up" ; es_color="$GREEN"
      elif [[ "$es_http" == "000" ]]; then
        es_status="down" ; es_color="$RED"
      else
        es_status="starting" ; es_color="$YELLOW"
      fi
    fi

    echo "  ${BOLD}$label${NC}"
    echo "    Kibana :${kibana_port}  ${kbn_color}${kbn_status}${NC}"
    echo "    ES     ${es_display}  ${es_color}${es_status}${NC}"
    echo ""
  }

  # kibana-main
  if tmux has-session -t "kibana-main" 2>/dev/null && [[ -f "$KIBANA_MAIN_DIR/config/kibana.dev.yml" ]]; then
    local main_branch
    main_branch=$(git -C "$KIBANA_MAIN_DIR" rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")
    check_session "kibana-main ($main_branch)" "$KIBANA_MAIN_DIR/config/kibana.dev.yml"
  fi

  # kibana-feat
  if tmux has-session -t "kibana-feat" 2>/dev/null && [[ -f "$STATE_FILE" ]]; then
    source "$STATE_FILE"
    if [[ -f "$FEAT_DIR/config/kibana.dev.yml" ]]; then
      check_session "kibana-feat ($FEAT_BRANCH)" "$FEAT_DIR/config/kibana.dev.yml"
    fi
  fi

  # Hotfix sessions
  local wt_name session_name
  for yml in "$WORKTREE_BASE"/*/config/kibana.dev.yml; do
    [[ -f "$yml" ]] || continue
    wt_name=$(echo "$yml" | sed "s|$WORKTREE_BASE/||" | sed 's|/config/kibana.dev.yml||')
    [[ -n "${FEAT_DIR:-}" && "$WORKTREE_BASE/$wt_name" == "$FEAT_DIR" ]] && continue
    session_name=$(echo "kibana-$wt_name" | tr '.' '-')
    tmux has-session -t "$session_name" 2>/dev/null || continue
    check_session "$session_name" "$yml"
  done

  if [[ "$has_sessions" == false ]]; then
    echo "  ${YELLOW}No active sessions found.${NC}"
    echo "  Start with: ${GREEN}${DEV_START_CMD:-./dev-start.sh}${NC}"
  fi

  echo ""
}
