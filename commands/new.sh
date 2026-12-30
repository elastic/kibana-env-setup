# ============================================================
#  new.sh
#  new: a temporary session and worktree for a PR review or hotfix.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

cmd_new() {
  local branch="" mode="--lightweight" use_remote=false SERVERLESS_TYPE="" custom_name="" pr_ref="" use_fork=false pr_num=""

  # Parse arguments: branch name, --full, --remote, --serverless[=type], --name=<dir>, --pr <n|url>, --fork
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --full)   mode="--full"; shift ;;
      --remote) use_remote=true; shift ;;
      --name=*) custom_name="${1#--name=}"; shift ;;
      --pr=*)   pr_ref="${1#--pr=}"; shift ;;
      --pr)     pr_ref="$2"; shift; [[ $# -gt 0 ]] && shift ;;
      --fork)   use_fork=true; shift ;;
      --serverless|--serverless=*) parse_serverless_flag "$1" || exit 1; shift ;;
      *)        branch="$1"; shift ;;
    esac
  done

  # --pr: the branch name comes from the PR (looked up first, fetched later with the branch check below)
  if [[ -n "$pr_ref" ]]; then
    if [[ -n "$branch" ]]; then
      echo "${RED}Error:${NC} Give either a branch name or --pr, not both."
      exit 1
    fi
    pr_num=$(parse_pr_ref "$pr_ref") || {
      echo "${RED}Error:${NC} '$pr_ref' is not a PR number or a github.com/.../pull/<n> URL."
      exit 1
    }
    resolve_pr "$pr_num" || exit 1
    branch="$PR_BRANCH"
  fi

  if [[ -z "$branch" ]]; then
    echo "${RED}Error:${NC} Please provide a branch name or --pr <number>."
    echo "  Usage: ${GREEN}${DEV_START_CMD:-./dev-start.sh} new <branch> | --pr <number|url> [--fork] [--full] [--remote | --serverless[=oblt|security|es]]${NC}"
    exit 1
  fi
  if [[ "$use_remote" == true && -n "$SERVERLESS_TYPE" ]]; then
    echo "${RED}Error:${NC} Cannot use both --remote and --serverless."
    exit 1
  fi

  local session short_name worktree_dir
  session=$(branch_to_session "$branch")
  short_name="${custom_name:-$(echo "$branch" | sed 's|.*/||')}"   # --name=<dir> overrides the branch-derived folder name
  validate_worktree_name "$short_name" || exit 1
  worktree_dir="$WORKTREE_BASE/$short_name"
  check_reusable_worktree "$worktree_dir" "$branch" || exit 1

  if tmux has-session -t "$session" 2>/dev/null; then
    echo "${YELLOW}Session '$session' already exists. Attaching...${NC}"
    tmux_attach "$session"
    exit 0
  fi

  # A new session gets fresh ports, so ANY running serverless ES belongs to another session
  if [[ -n "$SERVERLESS_TYPE" ]]; then
    ensure_no_other_serverless_es "-" || exit 1
  fi

  # A colleague's PR (--pr, or an open PR whose head branch matches): fetch it into a local branch first
  # (--fork also adds the author's fork as a remote and tracks it, so you can push back)
  prepare_pr_branch "$branch" "$pr_num" "$use_fork" || exit 1

  # Auto-create branch from upstream main if it doesn't exist locally or on origin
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
    echo "${BLUE}→${NC} Reusing existing worktree at $worktree_dir"
  fi

  local ports kibana_port es_port
  echo "${BLUE}→${NC} Finding available ports..."
  ports=$(find_free_ports)
  kibana_port=$(echo "$ports" | awk '{print $1}')
  es_port=$(echo "$ports" | awk '{print $2}')

  if [[ -n "$SERVERLESS_TYPE" ]]; then
    generate_serverless_kibana_dev_yml "$worktree_dir" "$kibana_port" "$es_port" "$SERVERLESS_TYPE"
  elif [[ "$use_remote" == true ]]; then
    generate_remote_kibana_dev_yml "$worktree_dir" "$kibana_port"
  elif [[ -f "$worktree_dir/config/kibana.dev.yml" ]]; then
    echo "${YELLOW}⚠${NC} kibana.dev.yml already exists — keeping existing config."
    echo "${YELLOW}  Delete $worktree_dir/config/kibana.dev.yml and re-run to regenerate with fresh ports.${NC}"
    local existing_k
    existing_k=$(grep -E "^ *port:" "$worktree_dir/config/kibana.dev.yml" 2>/dev/null | head -1 | awk '{print $2}')
    local existing_es
    existing_es=$(grep -E "^ *- \"?https?://localhost:" "$worktree_dir/config/kibana.dev.yml" 2>/dev/null | head -1 | sed 's|.*://localhost:||' | tr -d ' "')
    [[ -n "$existing_k" ]] && kibana_port="$existing_k"
    [[ -n "$existing_es" ]] && es_port="$existing_es"
  else
    generate_kibana_dev_yml "$worktree_dir" "$kibana_port" "$es_port"
  fi
  generate_cursor_mcp_json "$worktree_dir" "$kibana_port" "localhost"

  echo "${BLUE}→${NC} Creating tmux session ${BOLD}$session${NC}..."
  tmux new-session -d -s "$session" -c "$worktree_dir"

  if [[ "$mode" == "--full" ]]; then
    build_kibana_session "$session" "$worktree_dir" "$kibana_port" "$es_port" "localhost" "$short_name"
  else
    build_lightweight_session "$session" "$worktree_dir" "$kibana_port" "$es_port" "localhost" "$short_name"
  fi

  echo ""
  echo "${GREEN}✓${NC} Session '${BOLD}$session${NC}' ready"
  if [[ -n "$SERVERLESS_TYPE" ]]; then
    echo "   Kibana  → http://localhost:${kibana_port}  (auto-starts after serverless ES is ready)"
    echo "   ES      → http://localhost:${es_port}  (serverless ${SERVERLESS_TYPE}, Docker)"
    echo "   ${YELLOW}Note:${NC} serverless ES uses fixed Docker container names — run only one serverless session at a time."
  elif [[ "$use_remote" == true ]]; then
    local remote_host
    remote_host=$(grep -E "^ *hosts:" "$REMOTE_ES_CONFIG" 2>/dev/null | head -1 | sed 's|.*hosts: *||' | tr -d '"' | tr -d ' ')
    echo "   Kibana  → http://localhost:${kibana_port}  (auto-starts — remote ES)"
    echo "   ES      → ${BLUE}${remote_host}${NC}  (from ~/.kibana-remote-es.yml)"
  else
    echo "   Kibana  → http://localhost:${kibana_port}  (auto-starts after ES is ready)"
    echo "   ES      → http://localhost:${es_port}"
  fi
  echo "   Cursor  → KIBANA_URL set to http://localhost:${kibana_port}"
  echo ""
  echo "  Switch sessions:  Ctrl-a s"
  echo ""

  tmux_attach "$session"
}
