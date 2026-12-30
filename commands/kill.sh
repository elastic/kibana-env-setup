# ============================================================
#  kill.sh
#  kill / kill-all: remove a session and its worktree, optionally its ES data.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

# Offer to delete the ES data of a killed branch (the folder is named after the branch).
# $1 = folder name, $2 = ask | keep | delete. Never touches the kibana-main data folder.
offer_delete_es_data() {
  local name="$1" mode="${2:-ask}" dir size answer
  dir="$ES_DATA_BASE/$name"
  [[ -n "$name" && "$name" != "$MAIN_DATA_FOLDER" && -d "$dir" ]] || return 0
  size=$(du -sh "$dir" 2>/dev/null | awk '{print $1}')
  case "$mode" in
    keep)
      echo "${YELLOW}↩${NC} Kept ES data: $dir ($size)"
      return 0 ;;
    delete) ;;
    *)
      if [[ ! -t 0 ]]; then
        echo "${YELLOW}↩${NC} Kept ES data: $dir ($size). Delete it with: ${DEV_START_CMD:-./dev-start.sh} clean $name"
        return 0
      fi
      printf "  Also delete its ES data (%s)? [Y/n]: " "$size"
      read -r answer
      if [[ "$answer" == [nN]* ]]; then
        echo "${YELLOW}↩${NC} Kept ES data: $dir. Delete it later with: ${DEV_START_CMD:-./dev-start.sh} clean $name"
        return 0
      fi ;;
  esac
  rm -rf "$dir" && echo "${GREEN}✓${NC} ES data removed ($size)."
}

cmd_kill() {
  local branch="" data_mode="ask" arg
  for arg in "$@"; do
    case "$arg" in
      --keep-data)   data_mode="keep" ;;
      --delete-data) data_mode="delete" ;;
      *)             branch="$arg" ;;
    esac
  done
  if [[ -z "$branch" ]]; then
    echo "${RED}Error:${NC} Please provide a branch name."
    exit 1
  fi

  local session short_name worktree_dir
  session=$(branch_to_session "$branch")
  short_name=$(echo "$branch" | sed 's|.*/||')
  # Find worktree by matching branch name in git worktree list
  worktree_dir=$(git -C "$KIBANA_MAIN_DIR" worktree list 2>/dev/null \
    | grep "\[$short_name\]\|\[$branch\]" \
    | awk '{print $1}' | head -1)
  # Fall back to derived path if not found via git
  [[ -z "$worktree_dir" ]] && worktree_dir="$WORKTREE_BASE/$short_name"

  if tmux has-session -t "$session" 2>/dev/null; then
    tmux kill-session -t "$session"
    echo "${GREEN}✓${NC} Killed session '$session'."
  else
    echo "${YELLOW}⚠${NC} No session found for '$session'."
  fi

  if [[ -d "$worktree_dir" ]]; then
    remove_fleet_containers "$worktree_dir"
    if [[ -n "$(get_serverless_type "$worktree_dir")" ]]; then
      local kill_es_port
      kill_es_port=$(grep -E "^ *- \"?https?://localhost:" "$worktree_dir/config/kibana.dev.yml" 2>/dev/null \
        | head -1 | sed 's|.*://localhost:||' | tr -d ' "')
      # No port readable → pass a value that can't match, so a running cluster is kept
      remove_serverless_es_containers "${kill_es_port:-unknown}"
    fi
    echo "${BLUE}→${NC} Removing worktree at $worktree_dir..."
    if ! git -C "$KIBANA_MAIN_DIR" worktree remove "$worktree_dir" --force 2>/dev/null; then
      echo "${YELLOW}⚠${NC} git worktree remove failed — force-deleting..."
      rm -rf "$worktree_dir"
      git -C "$KIBANA_MAIN_DIR" worktree prune 2>/dev/null
    fi
    echo "${GREEN}✓${NC} Worktree removed."
  else
    echo "${YELLOW}⚠${NC} No worktree found at $worktree_dir."
  fi

  offer_delete_es_data "$short_name" "$data_mode"
}

cmd_kill_all() {
  echo "${YELLOW}Killing all kibana-* sessions...${NC}"
  tmux list-sessions 2>/dev/null | grep "^kibana" | cut -d: -f1 | while read s; do
    tmux kill-session -t "$s"
    echo "${GREEN}✓${NC} Killed: $s"
  done
}
