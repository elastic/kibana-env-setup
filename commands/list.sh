# ============================================================
#  list.sh
#  list: sessions, worktrees, port assignments and a memory summary.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

cmd_list() {
  echo ""
  echo "${BOLD}Active tmux sessions:${NC}"
  tmux list-sessions 2>/dev/null | grep "^kibana" | while read line; do
    echo "  ${GREEN}●${NC} $line"
  done

  echo ""
  echo "${BOLD}Git worktrees:${NC}"
  local wt_path
  git -C "$KIBANA_MAIN_DIR" worktree list 2>/dev/null | while read line; do
    wt_path=$(echo "$line" | awk '{print $1}')
    # Only show the main repo and worktrees under WORKTREE_BASE
    [[ "$wt_path" == "$KIBANA_MAIN_DIR" || "$wt_path" == "$WORKTREE_BASE"/* ]] || continue
    echo "  ${BLUE}↳${NC} $line"
  done

  echo ""
  echo "${BOLD}Port assignments:${NC}"
  local main_k_port main_es_display main_branch
  main_k_port=$(grep -E "^ *port:" "$KIBANA_MAIN_DIR/config/kibana.dev.yml" 2>/dev/null | head -1 | awk '{print $2}')
  main_es_display=$(get_es_display "$KIBANA_MAIN_DIR/config/kibana.dev.yml")
  main_branch=$(git -C "$KIBANA_MAIN_DIR" rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")
  printf "  %-30s →  Kibana :%-6s  ES %s\n" \
    "kibana-main ($main_branch)" "${main_k_port:-$MAIN_KIBANA_PORT}" "$main_es_display"

  if [[ -f "$STATE_FILE" ]]; then
    source "$STATE_FILE"
    local feat_k_port feat_es_display
    feat_k_port=$(grep -E "^ *port:" "$FEAT_DIR/config/kibana.dev.yml" 2>/dev/null | head -1 | awk '{print $2}')
    feat_es_display=$(get_es_display "$FEAT_DIR/config/kibana.dev.yml")
    printf "  %-30s →  Kibana :%-6s  ES %s\n" \
      "kibana-feat ($FEAT_BRANCH)" "${feat_k_port:-$FEAT_KIBANA_PORT}" "$feat_es_display"
  else
    printf "  %-30s →  ${YELLOW}not configured — run: ${DEV_START_CMD:-./dev-start.sh} switch <branch>${NC}\n" "kibana-feat"
  fi

  # Declare before the loop — zsh prints values if `local` is re-run on an
  # already-declared variable (second iteration onwards).
  local es_display
  for yml in "$WORKTREE_BASE"/*/config/kibana.dev.yml; do
    [[ -f "$yml" ]] || continue
    wt_name=$(echo "$yml" | sed "s|$WORKTREE_BASE/||" | sed 's|/config/kibana.dev.yml||')
    # skip the current feat worktree — already shown above
    [[ "$WORKTREE_BASE/$wt_name" == "$FEAT_DIR" ]] && continue
    # skip if no active tmux session for this worktree
    session_name=$(echo "kibana-$wt_name" | tr '.' '-')
    tmux has-session -t "$session_name" 2>/dev/null || continue
    k_port=$(grep -E "^ *port:" "$yml" 2>/dev/null | head -1 | awk '{print $2}')
    es_display=$(get_es_display "$yml")
    printf "  %-30s →  Kibana :%-6s  ES %s\n" \
      "kibana-$wt_name" "$k_port" "$es_display"
  done

  # Port mismatch warnings
  local warnings=()

  # kibana-main
  if [[ -f "$KIBANA_MAIN_DIR/config/kibana.dev.yml" ]]; then
    local chk_main_k chk_main_es
    chk_main_k=$(grep -E "^ *port:" "$KIBANA_MAIN_DIR/config/kibana.dev.yml" 2>/dev/null | head -1 | awk '{print $2}')
    chk_main_es=$(grep -E "^ *- \"?https?://localhost:" "$KIBANA_MAIN_DIR/config/kibana.dev.yml" 2>/dev/null | head -1 | sed 's|.*://localhost:||' | tr -d ' "')
    if [[ -n "$chk_main_k" && "$chk_main_k" != "$MAIN_KIBANA_PORT" ]]; then
      warnings+=("kibana-main: kibana.dev.yml has Kibana port $chk_main_k but expected $MAIN_KIBANA_PORT — fix: manually update to $MAIN_KIBANA_PORT or delete the file and re-run: ${DEV_START_CMD:-./dev-start.sh}")
    fi
    if [[ -n "$chk_main_es" && "$chk_main_es" != "$MAIN_ES_PORT" ]]; then
      warnings+=("kibana-main: kibana.dev.yml has ES port $chk_main_es but expected $MAIN_ES_PORT — fix: manually update to $MAIN_ES_PORT or delete the file and re-run: ${DEV_START_CMD:-./dev-start.sh}")
    fi
  fi

  # kibana-feat
  if [[ -f "$STATE_FILE" ]]; then
    source "$STATE_FILE"
    if [[ -f "$FEAT_DIR/config/kibana.dev.yml" ]]; then
      existing_k=$(grep -E "^ *port:" "$FEAT_DIR/config/kibana.dev.yml" 2>/dev/null | head -1 | awk '{print $2}')
      existing_es=$(grep -E "^ *- \"?https?://localhost:" "$FEAT_DIR/config/kibana.dev.yml" 2>/dev/null | head -1 | sed 's|.*://localhost:||' | tr -d ' "')
      if [[ -n "$existing_k" && "$existing_k" != "$FEAT_KIBANA_PORT" ]]; then
        warnings+=("kibana-feat: kibana.dev.yml has Kibana port $existing_k but expected $FEAT_KIBANA_PORT — run: ${DEV_START_CMD:-./dev-start.sh} switch $FEAT_BRANCH")
      fi
      if [[ -n "$existing_es" && "$existing_es" != "$FEAT_ES_PORT" ]]; then
        warnings+=("kibana-feat: kibana.dev.yml has ES port $existing_es but expected $FEAT_ES_PORT — run: ${DEV_START_CMD:-./dev-start.sh} switch $FEAT_BRANCH")
      fi
    fi
  fi

  if [[ ${#warnings[@]} -gt 0 ]]; then
    echo ""
    echo "${BOLD}${YELLOW}⚠ Port mismatches detected:${NC}"
    for w in "${warnings[@]}"; do
      echo "  ${YELLOW}⚠${NC} $w"
    done
  fi

  print_memory_summary

  echo ""
}

# Approximate memory footprint of the dev environment, with a warning when it gets heavy.
# Every Kibana dev instance runs its own server + rspack optimizer watcher, and serverless
# ES adds Docker nodes — several at once can exhaust RAM (Fleet/ES request timeouts,
# "system has run out of application memory"). Thresholds: MEM_WARN_GB (default 16) of
# Kibana/ES host processes + serverless ES containers (docker stats), or more than MEM_WARN_INSTANCES (default 3) RUNNING Kibana instances
# (idle tmux sessions cost almost nothing, so they are shown but not counted).
# Note: `ps` RSS excludes macOS-compressed/swapped memory, so Activity Monitor can show more.
MEM_WARN_GB="${MEM_WARN_GB:-16}"
MEM_WARN_INSTANCES="${MEM_WARN_INSTANCES:-3}"
print_memory_summary() {
  local sessions kibanas node_gb docker_bytes docker_gb sl_containers heavy=false
  sessions=$(tmux list-sessions -F '#{session_name}' 2>/dev/null | grep -c '^kibana')
  # Running Kibana instances = distinct --port values on `scripts/kibana` processes
  # (the dev server and its child share the same args; kbn-start.sh always passes --port)
  kibanas=$(ps -axo command= 2>/dev/null | grep 'scripts/kibana' | grep -v grep \
    | grep -o -- '--port=[0-9]*' | sort -u | wc -l | tr -d ' ')
  # RSS of Kibana dev servers / optimizer / `es` wrappers (node) and local ES (java under .es/)
  node_gb=$(ps -axo rss=,command= 2>/dev/null \
    | awk '(/node/ && /(scripts\/(kibana|es|serverless)|rspack|kbn)/) || (/java/ && /(\.es\/|elasticsearch)/) { s += $1 } END { printf "%.1f", s / 1048576 }')

  echo ""
  echo "${BOLD}Memory (approx):${NC}"
  printf "  %-24s %s GB  (%s Kibana running, %s tmux session(s))\n" "Kibana/ES (resident)" "${node_gb:-0}" "${kibanas:-0}" "$sessions"

  # Serverless ES runs inside Docker's VM, invisible to `ps` above → add the containers'
  # actual usage from `docker stats` (not the VM limit) so the warning reflects it.
  local sl_ids sl_gb="0" total_gb
  if command -v docker >/dev/null 2>&1; then
    sl_ids=$(docker ps -q --filter "name=^es0[0-9]$" --filter "name=^uiam$" --filter "name=^uiam-cosmosdb$" 2>/dev/null)
    if [[ -n "$sl_ids" ]]; then
      sl_containers=$(docker ps -q --filter "name=^es0[0-9]$" 2>/dev/null | wc -l | tr -d ' ')
      # MemUsage looks like "1.43GiB / 7.65GiB" → sum the first value, normalised to GB
      sl_gb=$(docker stats --no-stream --format '{{.MemUsage}}' ${(f)sl_ids} 2>/dev/null \
        | awk '{ v = $1; n = v + 0;
                 if (v ~ /GiB|GB/) s += n; else if (v ~ /MiB|MB/) s += n / 1024; else if (v ~ /KiB|kB/) s += n / 1048576 }
               END { printf "%.1f", s }')
      printf "  %-24s %s GB  (%s ES node(s) + UIAM, from docker stats)\n" "Serverless ES (Docker)" "${sl_gb:-0}" "$sl_containers"
    fi
    docker_bytes=$(docker info --format '{{.MemTotal}}' 2>/dev/null)
    if [[ -n "$docker_bytes" ]]; then
      docker_gb=$(awk -v b="$docker_bytes" 'BEGIN { printf "%.0f", b / 1073741824 }')
      printf "  %-24s %s GB  (cap on the VM, not current usage)\n" "Docker VM limit" "$docker_gb"
    fi
  fi
  total_gb=$(awk -v a="${node_gb:-0}" -v b="${sl_gb:-0}" 'BEGIN { printf "%.1f", a + b }')

  if awk -v n="$total_gb" -v t="$MEM_WARN_GB" 'BEGIN { exit !(n > t) }' || [[ "${kibanas:-0}" -gt "$MEM_WARN_INSTANCES" ]]; then
    heavy=true
  fi
  if [[ "$heavy" == true ]]; then
    echo "  ${YELLOW}⚠${NC} Heavy: each Kibana dev instance runs its own optimizer, serverless ES adds Docker ES nodes."
    echo "    Stop idle sessions (${GREEN}kill <branch>${NC}), restart secondary ones with ${GREEN}restart <s> --no-watch${NC},"
    echo "    and check ${GREEN}docker stats --no-stream${NC}; Docker Desktop's memory cap (~10-12 GB is enough) bounds how far its VM grows."
  fi
}
