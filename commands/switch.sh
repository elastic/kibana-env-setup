# ============================================================
#  switch.sh
#  switch: point kibana-feat at another branch (destructive for the old worktree).
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

cmd_switch() {
  local branch="" use_remote=false SERVERLESS_TYPE="" custom_name=""

  # Parse arguments: branch name and optional --remote / --serverless[=type] / --name=<dir> flags
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --remote) use_remote=true; shift ;;
      --name=*) custom_name="${1#--name=}"; shift ;;
      --serverless|--serverless=*) parse_serverless_flag "$1" || exit 1; shift ;;
      *)        branch="$1"; shift ;;
    esac
  done

  if [[ -z "$branch" ]]; then
    echo "${RED}Error:${NC} Please provide a branch name."
    echo "  Usage: ${GREEN}./dev-start.sh switch <branch> [--remote | --serverless[=oblt|security|es]]${NC}"
    exit 1
  fi
  if [[ "$use_remote" == true && -n "$SERVERLESS_TYPE" ]]; then
    echo "${RED}Error:${NC} Cannot use both --remote and --serverless."
    exit 1
  fi
  # Before touching anything: kibana-feat's own serverless ES (on FEAT_ES_PORT) is fine to replace
  if [[ -n "$SERVERLESS_TYPE" ]]; then
    ensure_no_other_serverless_es "$FEAT_ES_PORT" || exit 1
  fi

  local short_name worktree_dir
  short_name="${custom_name:-$(echo "$branch" | sed 's|.*/||')}"   # --name=<dir> overrides the branch-derived folder name
  validate_worktree_name "$short_name" || exit 1
  worktree_dir="$WORKTREE_BASE/$short_name"
  # Before stopping kibana-feat or removing anything: refuse a folder that belongs to another branch
  check_reusable_worktree "$worktree_dir" "$branch" || exit 1

  echo ""
  echo "${BOLD}Switching kibana-feat → $branch${NC}"
  echo ""

  # Auto-create branch from upstream main if it doesn't exist locally or on origin
  # Done first — before killing any session — so we fail safe if the branch can't be created
  if ! git -C "$KIBANA_MAIN_DIR" rev-parse --verify "$branch" &>/dev/null && \
     ! git -C "$KIBANA_MAIN_DIR" rev-parse --verify "refs/remotes/origin/$branch" &>/dev/null; then
    echo "${BLUE}→${NC} Branch '$branch' not found — fetching upstream and creating branch..."

    git -C "$KIBANA_MAIN_DIR" fetch upstream
    if [[ $? -ne 0 ]]; then
      echo "${RED}Error:${NC} Failed to fetch from upstream — check your upstream remote."
      exit 1
    fi

    git -C "$KIBANA_MAIN_DIR" branch "$branch" upstream/main
    if [[ $? -ne 0 ]]; then
      echo "${RED}Error:${NC} Failed to create branch '$branch'."
      exit 1
    fi
    echo "${GREEN}✓${NC} Branch '$branch' created from upstream/main"
  fi

  if tmux has-session -t "kibana-feat" 2>/dev/null; then
    echo "${BLUE}→${NC} Stopping current kibana-feat session..."
    tmux kill-session -t "kibana-feat"
    echo "${GREEN}✓${NC} Session stopped."
  fi

  if [[ -f "$STATE_FILE" ]]; then
    source "$STATE_FILE"
    # Old feat was serverless → its Docker ES containers outlive the tmux session
    # and would clash (fixed container names) with the next serverless start.
    if [[ -n "${FEAT_DIR:-}" && -n "$(get_serverless_type "$FEAT_DIR")" ]]; then
      remove_serverless_es_containers "$FEAT_ES_PORT"
    fi
    if [[ -n "${FEAT_DIR:-}" && "$FEAT_DIR" != "$worktree_dir" && -d "$FEAT_DIR" ]]; then
      remove_fleet_containers "$FEAT_DIR"
      echo "${BLUE}→${NC} Removing old worktree at $FEAT_DIR..."
      if ! git -C "$KIBANA_MAIN_DIR" worktree remove "$FEAT_DIR" --force 2>/dev/null; then
        echo "${YELLOW}⚠${NC} git worktree remove failed (directory not empty) — force-deleting..."
        rm -rf "$FEAT_DIR"
        git -C "$KIBANA_MAIN_DIR" worktree prune 2>/dev/null
      fi
      echo "${GREEN}✓${NC} Old worktree removed."
    fi
  fi

  if [[ ! -d "$worktree_dir" ]]; then
    echo "${BLUE}→${NC} Creating worktree for ${BOLD}$branch${NC}..."
    mkdir -p "$WORKTREE_BASE"
    git -C "$KIBANA_MAIN_DIR" worktree add "$worktree_dir" "$branch"
    if [[ $? -ne 0 ]]; then
      echo "${RED}Error:${NC} Failed to create worktree."
      exit 1
    fi
    echo "${GREEN}✓${NC} Worktree created at $worktree_dir"
  else
    echo "${BLUE}→${NC} Worktree already exists at $worktree_dir, reusing."
  fi

  if [[ -n "$SERVERLESS_TYPE" ]]; then
    generate_serverless_kibana_dev_yml "$worktree_dir" "$FEAT_KIBANA_PORT" "$FEAT_ES_PORT" "$SERVERLESS_TYPE"
  elif [[ "$use_remote" == true ]]; then
    generate_remote_kibana_dev_yml "$worktree_dir" "$FEAT_KIBANA_PORT"
  else
    generate_kibana_dev_yml "$worktree_dir" "$FEAT_KIBANA_PORT" "$FEAT_ES_PORT"
  fi
  generate_cursor_mcp_json "$worktree_dir" "$FEAT_KIBANA_PORT" "$FEAT_HOST"
  save_feat_state "$branch" "$worktree_dir"

  echo "${BLUE}→${NC} Creating kibana-feat session..."
  tmux new-session -d -s "kibana-feat" -c "$worktree_dir"
  build_kibana_session "kibana-feat" "$worktree_dir" \
    "$FEAT_KIBANA_PORT" "$FEAT_ES_PORT" "$FEAT_HOST" "$short_name"

  echo ""
  echo "${GREEN}✓${NC} kibana-feat is now on ${BOLD}$branch${NC}"
  if [[ -n "$SERVERLESS_TYPE" ]]; then
    echo "   Kibana  → http://localhost:${FEAT_KIBANA_PORT}  (auto-starts after serverless ES is ready)"
    echo "   ES      → http://localhost:${FEAT_ES_PORT}  (serverless ${SERVERLESS_TYPE}, Docker)"
  elif [[ "$use_remote" == true ]]; then
    local remote_host
    remote_host=$(grep -E "^ *hosts:" "$REMOTE_ES_CONFIG" 2>/dev/null | head -1 | sed 's|.*hosts: *||' | tr -d '"' | tr -d ' ')
    echo "   Kibana  → http://localhost:${FEAT_KIBANA_PORT}  (auto-starts — remote ES)"
    echo "   ES      → ${BLUE}${remote_host}${NC}  (from ~/.kibana-remote-es.yml)"
  else
    echo "   Kibana  → http://localhost:${FEAT_KIBANA_PORT}  (auto-starts after ES is ready)"
    echo "   ES      → http://localhost:${FEAT_ES_PORT}"
  fi
  echo "   Cursor  → KIBANA_URL=http://${FEAT_HOST}:${FEAT_KIBANA_PORT}"
  echo ""

  tmux_attach "kibana-feat"
}
