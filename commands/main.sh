# ============================================================
#  main.sh
#  (no args) / --with-main: start or attach kibana-feat (and kibana-main), recover orphans.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

cmd_main() {
  if [[ ! -f "$KBN_START" ]]; then
    echo "${RED}Error:${NC} kbn-start.sh not found at $KBN_START"
    echo ""
    echo "  It should be in the scripts/ folder of your kibana-env-setup clone."
    echo "  If KBN_START is set in ~/.kibana-dev.conf, remove that line or fix the path."
    exit 1
  fi

  load_feat_state

  # kibana-main (optional: --with-main or START_MAIN=true)
  if [[ "$START_MAIN" == true ]]; then
    if ! tmux has-session -t "kibana-main" 2>/dev/null; then
      echo "${BLUE}→${NC} Creating ${BOLD}kibana-main${NC}  Kibana :$MAIN_KIBANA_PORT  ES :$MAIN_ES_PORT..."
      [[ ! -f "$KIBANA_MAIN_DIR/config/kibana.dev.yml" ]] && \
        generate_kibana_dev_yml "$KIBANA_MAIN_DIR" "$MAIN_KIBANA_PORT" "$MAIN_ES_PORT"
      generate_cursor_mcp_json "$KIBANA_MAIN_DIR" "$MAIN_KIBANA_PORT" "$MAIN_HOST"
      tmux new-session -d -s "kibana-main" -c "$KIBANA_MAIN_DIR"
      build_kibana_session "kibana-main" "$KIBANA_MAIN_DIR" \
        "$MAIN_KIBANA_PORT" "$MAIN_ES_PORT" "$MAIN_HOST" "$MAIN_DATA_FOLDER"
      echo "${GREEN}✓${NC} Session: kibana-main"
    elif session_servers_idle "kibana-main" "$MAIN_KIBANA_PORT" "$MAIN_ES_PORT"; then
      echo "${YELLOW}↩${NC} Session kibana-main exists but ES and Kibana are stopped. Starting them..."
      if require_docker_for_session "$KIBANA_MAIN_DIR"; then
        launch_session_servers "kibana-main" "$MAIN_KIBANA_PORT" "$MAIN_ES_PORT" "$MAIN_HOST" "$MAIN_DATA_FOLDER"
        finish_session_launch "kibana-main" "main" false
      fi
    else
      echo "${YELLOW}↩${NC} Session kibana-main already running, skipping."
    fi
  fi

  # kibana-feat
  if ! tmux has-session -t "kibana-feat" 2>/dev/null; then
    local feat_short
    feat_short=$(echo "$FEAT_BRANCH" | sed 's|.*/||')
    echo "${BLUE}→${NC} Creating ${BOLD}kibana-feat${NC} ($FEAT_BRANCH)  Kibana :$FEAT_KIBANA_PORT  ES :$FEAT_ES_PORT..."
    if [[ -f "$FEAT_DIR/config/kibana.dev.yml" ]]; then
      local existing_k existing_es
      existing_k=$(grep -E "^ *port:" "$FEAT_DIR/config/kibana.dev.yml" 2>/dev/null | head -1 | awk '{print $2}')
      existing_es=$(grep -E "^ *- \"?https?://localhost:" "$FEAT_DIR/config/kibana.dev.yml" 2>/dev/null | head -1 | sed 's|.*://localhost:||' | tr -d ' "')
      if { [[ -n "$existing_k" && "$existing_k" != "$FEAT_KIBANA_PORT" ]] || \
           [[ -n "$existing_es" && "$existing_es" != "$FEAT_ES_PORT" ]]; }; then
        echo "${YELLOW}⚠${NC} kibana.dev.yml has wrong ports (Kibana: $existing_k, ES: $existing_es) — regenerating..."
        generate_kibana_dev_yml "$FEAT_DIR" "$FEAT_KIBANA_PORT" "$FEAT_ES_PORT"
      fi
    else
      generate_kibana_dev_yml "$FEAT_DIR" "$FEAT_KIBANA_PORT" "$FEAT_ES_PORT"
    fi
    generate_cursor_mcp_json "$FEAT_DIR" "$FEAT_KIBANA_PORT" "$FEAT_HOST"
    tmux new-session -d -s "kibana-feat" -c "$FEAT_DIR"
    build_kibana_session "kibana-feat" "$FEAT_DIR" \
      "$FEAT_KIBANA_PORT" "$FEAT_ES_PORT" "$FEAT_HOST" "$feat_short"
    echo "${GREEN}✓${NC} Session: kibana-feat"
  elif session_servers_idle "kibana-feat" "$FEAT_KIBANA_PORT" "$FEAT_ES_PORT"; then
    echo "${YELLOW}↩${NC} Session kibana-feat exists but ES and Kibana are stopped. Starting them..."
    if require_docker_for_session "$FEAT_DIR"; then
      launch_session_servers "kibana-feat" "$FEAT_KIBANA_PORT" "$FEAT_ES_PORT" "$FEAT_HOST" "$(echo "$FEAT_BRANCH" | sed 's|.*/||')"
      finish_session_launch "kibana-feat" "feat" false
    fi
  else
    echo "${YELLOW}↩${NC} Session kibana-feat already running, skipping."
  fi

  # ── Recover orphaned worktree sessions ──
  recover_orphaned_sessions

  echo ""
  echo "${GREEN}✓${NC} All sessions ready:"
  echo "   kibana-feat  ($FEAT_BRANCH)"
  echo "     Kibana  → http://localhost:${FEAT_KIBANA_PORT}"
  echo "     Cursor  → KIBANA_URL=http://${FEAT_HOST}:${FEAT_KIBANA_PORT}"
  if [[ "$START_MAIN" == true ]] || tmux has-session -t "kibana-main" 2>/dev/null; then
    echo "   kibana-main"
    echo "     Kibana  → http://localhost:${MAIN_KIBANA_PORT}"
    echo "     Cursor  → KIBANA_URL=http://${MAIN_HOST}:${MAIN_KIBANA_PORT}"
  else
    echo "   (kibana-main is off: add --with-main, or START_MAIN=true in ~/.kibana-dev.conf)"
  fi
  echo ""
  echo "  Kibana auto-starts in each session once ES is ready."
  echo ""
  echo "  ${BOLD}Ctrl-a s${NC}  → session switcher"
  echo "  ${BOLD}Ctrl-a w${NC}  → window overview"
  echo ""

  tmux_attach "kibana-feat"
}
