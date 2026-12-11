# ============================================================
#  recover.sh
#  recover: recreate sessions for worktrees that lost theirs.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

cmd_recover() {
  echo ""
  echo "${BOLD}Recovering orphaned worktree sessions...${NC}"
  echo ""
  recover_orphaned_sessions
  if [[ ${RECOVERED_COUNT:-0} -eq 0 ]]; then
    echo "  ${GREEN}✓${NC} No orphaned worktrees found — all sessions are running."
  fi
  echo ""
}
