# ============================================================
#  state.sh
#  Feature-branch state file (~/.kibana-dev-state): which branch and folder kibana-feat uses.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

load_feat_state() {
  if [[ ! -f "$STATE_FILE" ]]; then
    echo "${RED}Error:${NC} No feat state found. Run this first:"
    echo ""
    echo "  ${GREEN}./dev-start.sh switch <your-feature-branch>${NC}"
    echo ""
    echo "  Example: ./dev-start.sh switch feature/slo-filters"
    exit 1
  fi
  source "$STATE_FILE"
}

save_feat_state() {
  local branch="$1" dir="$2"
  cat > "$STATE_FILE" <<EOF
# Auto-managed by dev-start.sh — do not edit manually
FEAT_BRANCH=$branch
FEAT_DIR=$dir
EOF
  echo "${GREEN}✓${NC} State saved → $STATE_FILE"
}
