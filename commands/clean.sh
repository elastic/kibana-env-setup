# ============================================================
#  clean.sh
#  clean: list or delete ES data folders, including --orphans.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

# List ES data folders that no worktree or session uses any more, then offer to delete them.
# In use: the kibana-main folder, the feat branch's folder, any folder named like a worktree
# (WORKTREE_BASE or `git worktree list`) and any folder with a running kibana-<name> session.
clean_orphans() {
  if [[ ! -d "$ES_DATA_BASE" ]]; then
    echo "${YELLOW}⚠${NC} No ES data directory found at $ES_DATA_BASE"
    return 0
  fi
  local in_use="$MAIN_DATA_FOLDER" wt_dirs sessions folder name size answer
  local orphans="" total_kb=0 count=0 kb
  if [[ -f "$STATE_FILE" ]]; then
    source "$STATE_FILE"
    in_use="$in_use"$'\n'"$(echo "$FEAT_BRANCH" | sed 's|.*/||')"
  fi
  if [[ -d "$WORKTREE_BASE" ]]; then
    wt_dirs=$(ls -1 "$WORKTREE_BASE" 2>/dev/null)
    in_use="$in_use"$'\n'"$wt_dirs"
  fi
  in_use="$in_use"$'\n'"$(git -C "$KIBANA_MAIN_DIR" worktree list 2>/dev/null \
    | awk '{print $1}' | sed 's|.*/||')"
  in_use="$in_use"$'\n'"$(git -C "$KIBANA_MAIN_DIR" worktree list 2>/dev/null \
    | sed -n 's/.*\[\(.*\)\]$/\1/p' | sed 's|.*/||')"
  sessions=$(tmux list-sessions -F '#S' 2>/dev/null)

  for folder in "$ES_DATA_BASE"/*/; do
    [[ -d "$folder" ]] || continue
    name=$(basename "$folder")
    echo "$in_use" | grep -qxF -- "$name" && continue
    echo "$sessions" | grep -qxF -- "kibana-$(echo "$name" | tr '.' '-')" && continue
    size=$(du -sh "$folder" 2>/dev/null | awk '{print $1}')
    kb=$(du -sk "$folder" 2>/dev/null | awk '{print $1}')
    total_kb=$(( total_kb + ${kb:-0} ))
    count=$(( count + 1 ))
    orphans="$orphans$name"$'\n'
    echo "  ${BLUE}↳${NC} $name  ($size)"
  done

  if [[ "$count" -eq 0 ]]; then
    echo "${GREEN}✓${NC} No orphaned ES data folders."
    return 0
  fi
  echo ""
  printf "  Delete these %s folders (about %s MB)? [y/N]: " "$count" "$(( total_kb / 1024 ))"
  read -r answer
  if [[ "$answer" != [yY]* ]]; then
    echo "${YELLOW}↩${NC} Nothing deleted."
    return 0
  fi
  echo "$orphans" | while read -r name; do
    [[ -n "$name" ]] && rm -rf "$ES_DATA_BASE/$name"
  done
  echo "${GREEN}✓${NC} Deleted $count orphaned ES data folders."
}

cmd_clean() {
  local target="${1:-}"

  if [[ -z "$target" ]]; then
    echo ""
    echo "${BOLD}ES data folders in $ES_DATA_BASE:${NC}"
    if [[ -d "$ES_DATA_BASE" ]]; then
      local total_size
      total_size=$(du -sh "$ES_DATA_BASE" 2>/dev/null | awk '{print $1}')
      # Declare before the loop: zsh prints the values if `local` is re-run on an
      # already-declared variable (second iteration onwards).
      local name size
      for folder in "$ES_DATA_BASE"/*/; do
        [[ -d "$folder" ]] || continue
        name=$(basename "$folder")
        size=$(du -sh "$folder" 2>/dev/null | awk '{print $1}')
        echo "  ${BLUE}↳${NC} $name  ($size)"
      done
      echo ""
      echo "  Total: $total_size"
    else
      echo "  ${YELLOW}(no ES data directory found)${NC}"
    fi
    echo ""
    echo "Usage:"
    echo "  ${GREEN}${DEV_START_CMD:-./dev-start.sh} clean main${NC}     → delete main-cluster data"
    echo "  ${GREEN}${DEV_START_CMD:-./dev-start.sh} clean feat${NC}     → delete feat worktree data"
    echo "  ${GREEN}${DEV_START_CMD:-./dev-start.sh} clean <name>${NC}   → delete specific data folder"
    echo "  ${GREEN}${DEV_START_CMD:-./dev-start.sh} clean --orphans${NC} → list data no worktree or session uses, then ask to delete"
    echo "  ${GREEN}${DEV_START_CMD:-./dev-start.sh} clean all${NC}      → delete ALL ES data"
    echo ""
    return
  fi

  local folder_name
  case "$target" in
    main)
      folder_name="$MAIN_DATA_FOLDER"
      ;;
    feat)
      if [[ -f "$STATE_FILE" ]]; then
        source "$STATE_FILE"
        folder_name=$(echo "$FEAT_BRANCH" | sed 's|.*/||')
      else
        echo "${RED}Error:${NC} No feat state found. Provide the folder name directly."
        echo "  Run ${GREEN}${DEV_START_CMD:-./dev-start.sh} clean${NC} to see available folders."
        return 1
      fi
      ;;
    --orphans)
      echo ""
      echo "${BOLD}Orphaned ES data (no worktree or session uses it):${NC}"
      clean_orphans
      return
      ;;
    all)
      if [[ -d "$ES_DATA_BASE" ]]; then
        local total_size
        total_size=$(du -sh "$ES_DATA_BASE" 2>/dev/null | awk '{print $1}')
        echo "${BLUE}→${NC} Removing ALL ES data ($total_size)..."
        rm -rf "$ES_DATA_BASE"
        echo "${GREEN}✓${NC} All ES data deleted. Clusters will start fresh."
      else
        echo "${YELLOW}⚠${NC} No ES data directory found at $ES_DATA_BASE"
      fi
      return
      ;;
    *)
      folder_name="$target"
      ;;
  esac

  local data_dir="$ES_DATA_BASE/$folder_name"
  if [[ -d "$data_dir" ]]; then
    local size
    size=$(du -sh "$data_dir" 2>/dev/null | awk '{print $1}')
    echo "${BLUE}→${NC} Removing ES data for '$folder_name' ($size)..."
    rm -rf "$data_dir"
    echo "${GREEN}✓${NC} Deleted $data_dir — ES will start with a fresh cluster."
  else
    echo "${YELLOW}⚠${NC} No data folder found at $data_dir"
    echo "  Run ${GREEN}${DEV_START_CMD:-./dev-start.sh} clean${NC} to see available folders."
  fi
}
