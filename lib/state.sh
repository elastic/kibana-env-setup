# ============================================================
#  state.sh
#  Feature-branch state file (~/.kibana-dev-state): which branch and folder kibana-feat uses.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

load_feat_state() {
  if [[ ! -f "$STATE_FILE" ]]; then
    echo "${RED}Error:${NC} No feat state found. Run this first:"
    echo ""
    echo "  ${GREEN}${DEV_START_CMD:-./dev-start.sh} switch <your-feature-branch>${NC}"
    echo ""
    echo "  Example: ${DEV_START_CMD:-./dev-start.sh} switch feature/slo-filters"
    exit 1
  fi
  source "$STATE_FILE"
}

save_feat_state() {
  local branch="$1" dir="$2"
  # ${(q)…} shell-quotes the values: this file is `source`d later, so a branch name with
  # e.g. $(…) or ; in it must stay a plain string, never run as code.
  cat > "$STATE_FILE" <<EOF
# Auto-managed by dev-start.sh — do not edit manually
FEAT_BRANCH=${(q)branch}
FEAT_DIR=${(q)dir}
EOF
  echo "${GREEN}✓${NC} State saved → $STATE_FILE"
}
