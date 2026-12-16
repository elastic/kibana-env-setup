#!/usr/bin/env zsh
# ============================================================
#  sync-skill.sh — sync kibana-dev-env skill to team repo
#
#  Copies the skill from this project (source of truth) to the
#  observability-dev repo for publishing to the team.
#
#  USAGE:
#    scripts/sync-skill.sh              copy + show diff
#    scripts/sync-skill.sh --dry-run    preview what would change
#
#  WORKFLOW:
#    1. Develop the skill here in kibana-env-setup
#    2. Run scripts/sync-skill.sh to copy to team repo
#    3. cd to team repo, review diff, commit, push, create PR
# ============================================================

set -euo pipefail

# ── CONFIG ────────────────────────────────────────────────
SCRIPT_DIR="${0:A:h:h}"   # repo root
SKILL_SRC="$SCRIPT_DIR/kibana-dev-env"
TEAM_REPO="${TEAM_REPO:-$HOME/Documents/Development/observability-dev}"
SKILL_DEST="$TEAM_REPO/docs/actionable-obs/ai_helpers/skills/kibana-dev-env"

# Scripts to include in the skill (source of truth is project root)
# The config/ files are copied flat into the skill's scripts/ folder.
# NOTE: the live config/kibana.dev.yml.template is intentionally NOT synced — the local
# copy holds real dev config (cluster creds, preconfigured connectors incl.
# secrets) and must not leak into the shared team repo. We sync the sanitized
# kibana.dev.yml.template.example instead; teammates copy it to their own
# kibana.dev.yml.template and fill in secrets locally.
SCRIPTS=(
  dev-start.sh
  scripts/kbn-start.sh
  scripts/run-checks.sh
  scripts/run-data.sh
  scripts/generate-monitors.js
  config/kibana-dev.conf.example
  config/kibana-remote-es.yml.example
  config/kibana.dev.yml.template.example
)
# Folders dev-start.sh loads at start; copied with their structure (scripts/lib, scripts/commands).
SCRIPT_DIRS=(lib commands)

# ── COLOURS ───────────────────────────────────────────────
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BLUE='\033[0;34m'
BOLD='\033[1m'
NC='\033[0m'

# ── CHECKS ────────────────────────────────────────────────
if [[ ! -d "$SKILL_SRC" ]]; then
  echo "${RED}Error:${NC} Skill source not found: $SKILL_SRC"
  exit 1
fi

if [[ ! -d "$TEAM_REPO" ]]; then
  echo "${RED}Error:${NC} Team repo not found: $TEAM_REPO"
  echo "  Set TEAM_REPO to override: TEAM_REPO=/path/to/repo scripts/sync-skill.sh"
  exit 1
fi

# ── DRY RUN ───────────────────────────────────────────────
if [[ "${1:-}" == "--dry-run" ]]; then
  echo "${BOLD}Dry run — comparing:${NC}"
  echo "  Skill:   ${BLUE}$SKILL_SRC${NC}"
  echo "  Scripts: ${BLUE}$SCRIPT_DIR/${NC} → ${BLUE}scripts/${NC}"
  echo "  Dest:    ${BLUE}$SKILL_DEST${NC}"
  echo ""

  if [[ ! -d "$SKILL_DEST" ]]; then
    echo "${YELLOW}Destination does not exist yet — all files would be new.${NC}"
    echo ""
    echo "Skill files:"
    find "$SKILL_SRC" -type f | while read -r f; do
      echo "  ${GREEN}+${NC} ${f#$SKILL_SRC/}"
    done
    echo ""
    echo "Scripts:"
    for s in "${SCRIPTS[@]}"; do
      echo "  ${GREEN}+${NC} scripts/${s:t}"
    done
    for d in "${SCRIPT_DIRS[@]}"; do
      echo "  ${GREEN}+${NC} scripts/$d/"
    done
  else
    # Use diff to show what would change (skill content)
    diff -rq "$SKILL_SRC" "$SKILL_DEST" --exclude scripts 2>/dev/null || true
    # Compare scripts
    for s in "${SCRIPTS[@]}"; do
      if [[ ! -f "$SKILL_DEST/scripts/${s:t}" ]]; then
        echo "Only in $SCRIPT_DIR: scripts/${s:t} (new)"
      elif ! diff -q "$SCRIPT_DIR/$s" "$SKILL_DEST/scripts/${s:t}" &>/dev/null; then
        echo "Files differ: scripts/${s:t}"
      fi
    done
    for d in "${SCRIPT_DIRS[@]}"; do
      diff -rq "$SCRIPT_DIR/$d" "$SKILL_DEST/scripts/$d" 2>/dev/null || echo "Folder differs or is new: scripts/$d/"
    done
    # Check if everything is in sync
    local_changes=false
    diff -rq "$SKILL_SRC" "$SKILL_DEST" --exclude scripts &>/dev/null || local_changes=true
    for s in "${SCRIPTS[@]}"; do
      [[ -f "$SKILL_DEST/scripts/${s:t}" ]] && diff -q "$SCRIPT_DIR/$s" "$SKILL_DEST/scripts/${s:t}" &>/dev/null || local_changes=true
    done
    for d in "${SCRIPT_DIRS[@]}"; do
      diff -rq "$SCRIPT_DIR/$d" "$SKILL_DEST/scripts/$d" &>/dev/null || local_changes=true
    done
    if [[ "$local_changes" == false ]]; then
      echo "${GREEN}✓ Already in sync — no changes needed.${NC}"
    fi
  fi
  exit 0
fi

# ── SYNC ──────────────────────────────────────────────────
echo "${BOLD}Syncing skill to team repo${NC}"
echo "  Skill:   ${BLUE}$SKILL_SRC${NC}"
echo "  Scripts: ${BLUE}$SCRIPT_DIR/${NC} → ${BLUE}scripts/${NC}"
echo "  Dest:    ${BLUE}$SKILL_DEST${NC}"
echo ""

# Create dest structure if needed
mkdir -p "$SKILL_DEST/scripts"

# Copy skill files (SKILL.md, references/) — delete stale files, but skip scripts/
rsync -av --delete --exclude scripts "$SKILL_SRC/" "$SKILL_DEST/"

# Clean scripts/ (files and lib/, commands/) so removed scripts don't linger
# (|| true: glob fails in zsh if empty)
rm -rf "$SKILL_DEST"/scripts/* 2>/dev/null || true

# Copy scripts from project root into scripts/ subfolder
for s in "${SCRIPTS[@]}"; do
  if [[ -f "$SCRIPT_DIR/$s" ]]; then
    cp "$SCRIPT_DIR/$s" "$SKILL_DEST/scripts/${s:t}"
    echo "  scripts/${s:t}"
  else
    echo "  ${YELLOW}⚠ Missing: $s${NC}"
  fi
done
for d in "${SCRIPT_DIRS[@]}"; do
  if [[ -d "$SCRIPT_DIR/$d" ]]; then
    cp -R "$SCRIPT_DIR/$d" "$SKILL_DEST/scripts/$d"
    echo "  scripts/$d/"
  else
    echo "  ${YELLOW}⚠ Missing folder: $d${NC}"
  fi
done

echo ""
echo "${GREEN}✓ Skill + scripts synced.${NC}"
echo ""

# Show git status in team repo
echo "${BOLD}Changes in team repo:${NC}"
(cd "$TEAM_REPO" && git diff --stat -- "docs/actionable-obs/ai_helpers/skills/kibana-dev-env/")

echo ""
echo "${YELLOW}Next steps:${NC}"
echo "  cd $TEAM_REPO"
echo "  git diff -- docs/actionable-obs/ai_helpers/skills/kibana-dev-env/"
echo "  # review, commit, push, create PR"
