# ============================================================
#  attach.sh
#  attach: attach to an existing session without starting anything.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

cmd_attach() {
  local branch="$1"
  if [[ -z "$branch" ]]; then
    echo "${RED}Error:${NC} Please provide a branch name."
    exit 1
  fi

  local session
  session=$(branch_to_session "$branch")

  if ! tmux has-session -t "$session" 2>/dev/null; then
    echo "${RED}Error:${NC} No session found for '$branch' (looked for '$session')."
    echo "  Run ${GREEN}${DEV_START_CMD:-./dev-start.sh} list${NC} to see active sessions."
    echo "  Run ${GREEN}${DEV_START_CMD:-./dev-start.sh} new $branch${NC} to create one."
    exit 1
  fi

  tmux_attach "$session"
}
