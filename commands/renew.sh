# ============================================================
#  renew.sh
#  renew: refresh remote ES credentials (oblt-cli) and handle version mismatches.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

# Helper: prompt to create a new oblt-cli cluster, parse the name, save it
# Returns 0 if cluster creation was initiated, 1 otherwise
offer_cluster_create() {
  printf "  Create a new cluster? [y/N] "
  read -r reply
  if [[ "$reply" != [yY] ]]; then
    echo "  Aborted."
    return 1
  fi

  echo ""
  echo "${BLUE}→${NC} Creating cluster..."
  local create_output
  create_output=$(eval "$OBLT_CLUSTER_CREATE_CMD" 2>&1)
  local create_rc=$?

  # Show the output so the user can see the GitHub PR link and Slack notice
  echo "$create_output"
  echo ""

  if [[ $create_rc -ne 0 ]]; then
    echo "${RED}Error:${NC} Cluster creation failed (exit code $create_rc)."
    return 1
  fi

  # Parse the new cluster name from "Cluster creation is requested : <name>"
  local new_cluster
  new_cluster=$(echo "$create_output" | sed -n 's/.*Cluster creation is requested *: *//p' | tr -d '[:space:]')

  if [[ -z "$new_cluster" ]]; then
    echo "${YELLOW}⚠${NC}  Could not parse the new cluster name from oblt-cli output."
    echo "  Once the cluster is ready, run:"
    echo "    ${GREEN}${DEV_START_CMD:-./dev-start.sh} renew --cluster-name <name> --save${NC}"
    return 1
  fi

  echo "${GREEN}✓${NC} New cluster: ${BOLD}$new_cluster${NC}"
  save_cluster_name_to_conf "$new_cluster"

  echo ""
  echo "  ${YELLOW}⏳${NC} Cluster is provisioning — you'll get a Slack notification when it's ready."
  echo "  Then run: ${GREEN}${DEV_START_CMD:-./dev-start.sh} renew${NC}"
  return 0
}

# Helper: destroy an old cluster and create a new one
# Usage: offer_cluster_replace <cluster_name>
# Returns 0 if creation was initiated, 1 otherwise
offer_cluster_replace() {
  local old_cluster="$1"

  echo ""
  echo "${BLUE}→${NC} Destroying old cluster '${old_cluster}'..."
  if ! oblt-cli cluster destroy --cluster-name "$old_cluster" 2>&1; then
    echo "${RED}Error:${NC} Failed to destroy cluster '$old_cluster'."
    echo "  You may need to destroy it manually:"
    echo "    ${GREEN}oblt-cli cluster destroy --cluster-name $old_cluster${NC}"
    echo ""
  else
    echo "${GREEN}✓${NC} Cluster '$old_cluster' destroyed."
    echo ""
  fi

  offer_cluster_create
  return $?
}

# Helper: check version mismatch between remote ES and local Kibana sessions
# Detects compatible sessions and offers to replace or add a cluster
# Usage: handle_version_mismatch <es_version> <cluster_name> <es_host_url>
# Returns 0 if user action was taken, 1 if skipped
handle_version_mismatch() {
  local es_version="$1" cluster_name="$2" es_host_url="$3"
  local es_mm
  es_mm=$(major_minor "$es_version")

  echo "${YELLOW}⚠${NC}  Version mismatch: ES is ${BOLD}$es_version${NC} but local Kibana needs a matching major.minor."
  echo ""

  # Collect all remote sessions and their Kibana versions
  local compatible_sessions=()
  local all_sessions_mismatched=true

  # Check kibana-main
  if [[ -f "$KIBANA_MAIN_DIR/config/kibana.dev.yml" ]] && \
     grep -q "Remote ES" "$KIBANA_MAIN_DIR/config/kibana.dev.yml" 2>/dev/null; then
    local main_kbn_ver main_kbn_mm
    main_kbn_ver=$(get_kibana_version "$KIBANA_MAIN_DIR")
    main_kbn_mm=$(major_minor "$main_kbn_ver")
    if [[ -n "$main_kbn_ver" && "$main_kbn_mm" == "$es_mm" ]]; then
      compatible_sessions+=("kibana-main (Kibana $main_kbn_ver — compatible)")
      all_sessions_mismatched=false
    fi
  fi

  # Check kibana-feat
  if [[ -f "$STATE_FILE" ]]; then
    source "$STATE_FILE"
    if [[ -n "${FEAT_DIR:-}" && -f "$FEAT_DIR/config/kibana.dev.yml" ]] && \
       grep -q "Remote ES" "$FEAT_DIR/config/kibana.dev.yml" 2>/dev/null; then
      local feat_kbn_ver feat_kbn_mm feat_name
      feat_kbn_ver=$(get_kibana_version "$FEAT_DIR")
      feat_kbn_mm=$(major_minor "$feat_kbn_ver")
      feat_name=$(basename "$FEAT_DIR")
      if [[ -n "$feat_kbn_ver" && "$feat_kbn_mm" == "$es_mm" ]]; then
        compatible_sessions+=("kibana-feat/$feat_name (Kibana $feat_kbn_ver — compatible)")
        all_sessions_mismatched=false
      fi
    fi
  fi

  # Check hotfix worktrees
  # Note: declare locals before the loop — zsh prints values if `local` is
  # called again on an already-declared variable (second iteration onwards).
  local wt_dir wt_name wt_kbn_ver wt_kbn_mm
  for yml in "$WORKTREE_BASE"/*/config/kibana.dev.yml; do
    [[ -f "$yml" ]] || continue
    grep -q "Remote ES" "$yml" 2>/dev/null || continue
    wt_dir=$(dirname "$(dirname "$yml")")
    wt_name=$(basename "$wt_dir")
    # Skip feat worktree (already handled above)
    [[ -n "${FEAT_DIR:-}" && "$wt_dir" == "$FEAT_DIR" ]] && continue
    wt_kbn_ver=$(get_kibana_version "$wt_dir")
    wt_kbn_mm=$(major_minor "$wt_kbn_ver")
    if [[ -n "$wt_kbn_ver" && "$wt_kbn_mm" == "$es_mm" ]]; then
      compatible_sessions+=("kibana-$wt_name (Kibana $wt_kbn_ver — compatible)")
      all_sessions_mismatched=false
    fi
  done

  # Check if other clusters already exist (user may have created one manually)
  local other_clusters=()
  if command -v oblt-cli &>/dev/null; then
    local all_clusters
    all_clusters=$(oblt-cli cluster list 2>&1 | sed -n '/CLUSTER NAME/,$ p' | tail -n +2 | sed 's/[^a-zA-Z0-9 _-]/ /g' | awk 'NF && $1 ~ /[a-z]/ {print $1}')
    while IFS= read -r c; do
      [[ -z "$c" ]] && continue
      # Exclude the current (mismatched) cluster
      [[ "$c" == "$cluster_name" ]] && continue
      other_clusters+=("$c")
    done <<< "$all_clusters"
  fi

  # Case 1 & 2: No compatible sessions — safe to destroy + create
  if [[ "$all_sessions_mismatched" == true ]]; then
    if [[ ${#other_clusters[@]} -gt 0 ]]; then
      echo "  Other clusters available:"
      local idx=1
      for c in "${other_clusters[@]}"; do
        echo "    ${GREEN}${idx})${NC} Switch to ${BOLD}$c${NC}"
        (( idx++ ))
      done
      echo "    ${GREEN}${idx})${NC} Destroy old cluster and create a new one"
      (( idx++ ))
      echo "    ${GREEN}${idx})${NC} Skip — do nothing"
      echo ""
      printf "  Choice [1-${idx}]: "
      read -r choice
      if [[ "$choice" =~ ^[0-9]+$ && "$choice" -ge 1 && "$choice" -le ${#other_clusters[@]} ]]; then
        local selected="${other_clusters[$((choice))]}"
        echo ""
        echo "${BLUE}→${NC} Switching to cluster '${BOLD}$selected${NC}'..."
        save_cluster_name_to_conf "$selected"
        # Re-run renew with the new cluster to fetch its credentials
        cmd_renew --cluster-name "$selected"
        return $?
      elif [[ "$choice" == "$(( ${#other_clusters[@]} + 1 ))" ]]; then
        offer_cluster_replace "$cluster_name"
        return $?
      fi
      echo "  Skipped."
      return 1
    else
      printf "  Destroy old cluster and create a new one? [y/N] "
      read -r reply
      if [[ "$reply" == [yY] ]]; then
        offer_cluster_replace "$cluster_name"
        return $?
      fi
      echo "  Skipped."
      return 1
    fi
  fi

  # Case 3: Some sessions still match the old cluster
  echo "  These sessions still use this cluster (ES $es_version):"
  for s in "${compatible_sessions[@]}"; do
    echo "    ${BLUE}↳${NC} $s"
  done
  echo ""
  echo "  Options:"
  local opt_num=1
  if [[ ${#other_clusters[@]} -gt 0 ]]; then
    for c in "${other_clusters[@]}"; do
      echo "    ${GREEN}${opt_num})${NC} Switch to ${BOLD}$c${NC}  ${GREEN}[recommended]${NC}"
      (( opt_num++ ))
    done
    echo "    ${GREEN}${opt_num})${NC} Create a ${BOLD}new${NC} cluster and keep the old one"
    (( opt_num++ ))
  else
    echo "    ${GREEN}${opt_num})${NC} Create a ${BOLD}new${NC} cluster and keep the old one  ${GREEN}[recommended]${NC}"
    (( opt_num++ ))
  fi
  local destroy_num=$opt_num
  echo "    ${GREEN}${opt_num})${NC} Destroy old cluster and create new (breaks sessions above)"
  (( opt_num++ ))
  local skip_num=$opt_num
  echo "    ${GREEN}${opt_num})${NC} Skip — do nothing"
  echo ""
  printf "  Choice [1-${opt_num}]: "
  read -r choice
  # Handle switch-to-existing-cluster choices
  if [[ ${#other_clusters[@]} -gt 0 && "$choice" =~ ^[0-9]+$ && \
        "$choice" -ge 1 && "$choice" -le ${#other_clusters[@]} ]]; then
    local selected="${other_clusters[$((choice))]}"
    echo ""
    echo "${BLUE}→${NC} Switching to cluster '${BOLD}$selected${NC}'..."
    save_cluster_name_to_conf "$selected"
    cmd_renew --cluster-name "$selected"
    return $?
  fi
  # Handle create / destroy / skip
  local create_num=$(( ${#other_clusters[@]} + 1 ))
  case "$choice" in
    "$create_num")
      offer_cluster_create
      return $?
      ;;
    "$destroy_num")
      offer_cluster_replace "$cluster_name"
      return $?
      ;;
    *)
      echo "  Skipped."
      return 1
      ;;
  esac
}

# Helper: save/update OBLT_CLUSTER_NAME in ~/.kibana-dev.conf
save_cluster_name_to_conf() {
  local name="$1"
  if [[ -f "$KIBANA_DEV_CONF" ]]; then
    if grep -q "^OBLT_CLUSTER_NAME=" "$KIBANA_DEV_CONF" 2>/dev/null; then
      sed "s|^OBLT_CLUSTER_NAME=.*|OBLT_CLUSTER_NAME=\"$name\"|" "$KIBANA_DEV_CONF" > "$KIBANA_DEV_CONF.tmp" && mv "$KIBANA_DEV_CONF.tmp" "$KIBANA_DEV_CONF"
    elif grep -q "^# *OBLT_CLUSTER_NAME=" "$KIBANA_DEV_CONF" 2>/dev/null; then
      sed "s|^# *OBLT_CLUSTER_NAME=.*|OBLT_CLUSTER_NAME=\"$name\"|" "$KIBANA_DEV_CONF" > "$KIBANA_DEV_CONF.tmp" && mv "$KIBANA_DEV_CONF.tmp" "$KIBANA_DEV_CONF"
    else
      echo "" >> "$KIBANA_DEV_CONF"
      echo "# Remote ES (oblt-cli)" >> "$KIBANA_DEV_CONF"
      echo "OBLT_CLUSTER_NAME=\"$name\"" >> "$KIBANA_DEV_CONF"
    fi
  else
    echo "# ~/.kibana-dev.conf — generated by dev-start.sh renew" > "$KIBANA_DEV_CONF"
    echo "OBLT_CLUSTER_NAME=\"$name\"" >> "$KIBANA_DEV_CONF"
  fi
  echo "${GREEN}✓${NC} Saved cluster name to $KIBANA_DEV_CONF"
}

cmd_renew() {
  local cluster_name=""
  local save_config=false
  local session_filter=""

  # Parse arguments
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --cluster-name) cluster_name="$2"; shift 2 ;;
      --session)      session_filter="$2"; shift 2 ;;
      --save)         save_config=true; shift ;;
      *)
        echo "${RED}Error:${NC} Unknown argument '$1'"
        echo "  Usage: ${GREEN}${DEV_START_CMD:-./dev-start.sh} renew [--cluster-name <name>] [--session <target>] [--save]${NC}"
        return 1
        ;;
    esac
  done

  # Fall back to saved cluster name from config
  if [[ -z "$cluster_name" ]]; then
    cluster_name="$OBLT_CLUSTER_NAME"
  fi

  # Auto-detect from oblt-cli cluster list
  if [[ -z "$cluster_name" ]] && command -v oblt-cli &>/dev/null; then
    echo "${BLUE}→${NC} No cluster name provided, detecting from oblt-cli..."
    local detected
    detected=$(oblt-cli cluster list 2>&1 | sed -n '/CLUSTER NAME/,$ p' | tail -n +2 | sed 's/[^a-zA-Z0-9 _-]/ /g' | awk 'NF && $1 ~ /[a-z]/ {print $1}')
    local cluster_count
    cluster_count=$(echo "$detected" | grep -c '[a-z]')

    if [[ "$cluster_count" -eq 1 ]]; then
      cluster_name=$(echo "$detected" | grep '[a-z]')
      echo "${GREEN}✓${NC} Found cluster: ${BOLD}$cluster_name${NC}"
    elif [[ "$cluster_count" -gt 1 ]]; then
      echo "${YELLOW}⚠${NC} Multiple clusters found:"
      echo "$detected" | grep '[a-z]' | while read -r c; do
        echo "    $c"
      done
      echo ""
      echo "  Specify which one: ${GREEN}${DEV_START_CMD:-./dev-start.sh} renew --cluster-name <name>${NC}"
      return 1
    fi
  fi

  if [[ -z "$cluster_name" ]]; then
    # No cluster found — offer to create one
    if ! command -v oblt-cli &>/dev/null; then
      echo "${RED}Error:${NC} No cluster name provided, auto-detect found nothing, and oblt-cli is not installed."
      echo "  Install it first: ${GREEN}https://github.com/elastic/observability-test-environments${NC}"
      return 1
    fi

    echo "${YELLOW}⚠${NC}  No active cluster found."
    echo ""
    echo "  Command: ${GREEN}$OBLT_CLUSTER_CREATE_CMD${NC}"
    echo ""
    offer_cluster_create
    return $?
  fi

  # Check that oblt-cli is available
  if ! command -v oblt-cli &>/dev/null; then
    echo "${RED}Error:${NC} oblt-cli not found in PATH."
    echo "  Install it first: ${GREEN}https://github.com/elastic/observability-test-environments${NC}"
    return 1
  fi

  echo "${BLUE}→${NC} Fetching kibana config from cluster '${BOLD}$cluster_name${NC}'..."

  # Checksum before fetch (to detect if credentials actually changed)
  local old_checksum=""
  if [[ -f "$REMOTE_ES_CONFIG" ]]; then
    old_checksum=$(md5 -q "$REMOTE_ES_CONFIG" 2>/dev/null || md5sum "$REMOTE_ES_CONFIG" 2>/dev/null | awk '{print $1}')
  fi

  # Fetch fresh kibana config from oblt-cli
  if ! oblt-cli cluster secrets kibana-config \
    --cluster-name "$cluster_name" \
    --output-file "$REMOTE_ES_CONFIG" 2>/dev/null; then
    echo "${RED}Error:${NC} Failed to fetch kibana config for cluster '$cluster_name'."
    echo "  (The cluster may have been destroyed, or credentials have expired.)"
    echo ""

    # Before offering to create, check if a different cluster is already running
    local fallback_detected
    fallback_detected=$(oblt-cli cluster list 2>&1 | sed -n '/CLUSTER NAME/,$ p' | tail -n +2 | sed 's/[^a-zA-Z0-9 _-]/ /g' | awk 'NF && $1 ~ /[a-z]/ {print $1}')
    local fallback_count
    fallback_count=$(echo "$fallback_detected" | grep -c '[a-z]')

    if [[ "$fallback_count" -eq 1 ]]; then
      local fallback_name
      fallback_name=$(echo "$fallback_detected" | grep '[a-z]')
      if [[ "$fallback_name" != "$cluster_name" ]]; then
        echo "${GREEN}✓${NC} Found a different active cluster: ${BOLD}$fallback_name${NC}"
        save_cluster_name_to_conf "$fallback_name"
        cmd_renew --cluster-name "$fallback_name"
        return $?
      fi
    elif [[ "$fallback_count" -gt 1 ]]; then
      echo "  Multiple clusters found — specify which one:"
      echo "$fallback_detected" | grep '[a-z]' | while read -r c; do
        echo "    ${GREEN}$c${NC}"
      done
      echo ""
      echo "  Run: ${GREEN}${DEV_START_CMD:-./dev-start.sh} renew --cluster-name <name>${NC}"
      return 1
    fi

    echo "  Or check your Google Cloud auth:"
    echo "    ${GREEN}gcloud auth login${NC}"
    echo ""
    offer_cluster_create
    return $?
  fi

  # Compare checksums to see if credentials actually changed
  local new_checksum=""
  new_checksum=$(md5 -q "$REMOTE_ES_CONFIG" 2>/dev/null || md5sum "$REMOTE_ES_CONFIG" 2>/dev/null | awk '{print $1}')
  local credentials_changed=true
  if [[ -n "$old_checksum" && "$old_checksum" == "$new_checksum" ]]; then
    credentials_changed=false
    echo "${GREEN}✓${NC} Credentials unchanged — already using this cluster."
  else
    echo "${GREEN}✓${NC} Remote ES config updated: $REMOTE_ES_CONFIG"
  fi

  # Save cluster name to config if requested
  if [[ "$save_config" == true ]]; then
    save_cluster_name_to_conf "$cluster_name"
    echo "  Next time you can just run: ${GREEN}${DEV_START_CMD:-./dev-start.sh} renew${NC}"
  fi

  # Regenerate kibana.dev.yml for active remote sessions
  # Run even when credentials_changed=false — a session may still point to a
  # different (old) cluster and need its kibana.dev.yml regenerated.
  {
    local regenerated=()
    local skipped=()
    local up_to_date=()

    # --session filter: resolve target to match against session labels
    # "main" → kibana-main, "feat" → kibana-feat, "<name>" → kibana-<name>
    # Empty means all remote sessions (original behaviour).
    local filter_label=""
    if [[ -n "$session_filter" ]]; then
      case "$session_filter" in
        main) filter_label="kibana-main" ;;
        feat) filter_label="kibana-feat" ;;
        *)    filter_label="kibana-$(echo "$session_filter" | sed 's|.*/||' | tr '.' '-')" ;;
      esac
    fi

    # Helper: should we process this session?
    should_process() {
      [[ -z "$filter_label" ]] || [[ "$1" == "$filter_label" ]]
    }

    # Get the new cluster's ES version for compatibility checks.
    # If we can't determine it, regenerate all sessions (safe default — same as before).
    local new_es_host new_es_ver new_es_mm
    new_es_host=$(grep -E "^ *hosts:" "$REMOTE_ES_CONFIG" 2>/dev/null | head -1 | sed 's|.*hosts: *||' | tr -d '"' | tr -d ' ')
    new_es_ver=$(get_remote_es_version "$new_es_host" "$REMOTE_ES_CONFIG")
    new_es_mm=$(major_minor "$new_es_ver")

    # Helper: check if a session's Kibana version is compatible with the new cluster
    is_session_compatible() {
      local session_dir="$1"
      # If we couldn't get the ES version, assume compatible (regenerate all)
      [[ -z "$new_es_ver" ]] && return 0
      local kbn_ver kbn_mm
      kbn_ver=$(get_kibana_version "$session_dir")
      [[ -z "$kbn_ver" ]] && return 0  # can't determine — assume compatible
      kbn_mm=$(major_minor "$kbn_ver")
      [[ "$kbn_mm" == "$new_es_mm" ]]
    }

    # Helper: check if a session's kibana.dev.yml points to a different ES host
    # than the current remote config (i.e. it was created against an older cluster).
    # Returns 0 (true) if the session needs regenerating, 1 if already up-to-date.
    is_session_stale() {
      local yml_path="$1"
      [[ "$credentials_changed" == true ]] && return 0  # global creds changed → always regenerate
      local session_host
      session_host=$(grep -E "^ *hosts:" "$yml_path" 2>/dev/null | head -1 | sed 's|.*hosts: *||' | tr -d '"' | tr -d ' ')
      [[ -z "$session_host" ]] && return 0  # can't determine — regenerate to be safe
      [[ "$session_host" != "$new_es_host" ]]
    }

    # Check kibana-main
    if should_process "kibana-main" && \
       [[ -f "$KIBANA_MAIN_DIR/config/kibana.dev.yml" ]] && \
       grep -q "Remote ES" "$KIBANA_MAIN_DIR/config/kibana.dev.yml" 2>/dev/null; then
      if ! is_session_stale "$KIBANA_MAIN_DIR/config/kibana.dev.yml"; then
        up_to_date+=("kibana-main")
      elif is_session_compatible "$KIBANA_MAIN_DIR"; then
        local main_port
        main_port=$(grep -E "^ *port:" "$KIBANA_MAIN_DIR/config/kibana.dev.yml" 2>/dev/null | head -1 | awk '{print $2}')
        generate_remote_kibana_dev_yml "$KIBANA_MAIN_DIR" "${main_port:-$MAIN_KIBANA_PORT}"
        regenerated+=("kibana-main")
      else
        local skip_ver
        skip_ver=$(get_kibana_version "$KIBANA_MAIN_DIR")
        skipped+=("kibana-main (Kibana ${skip_ver:-unknown})")
      fi
    fi

    # Check kibana-feat
    if should_process "kibana-feat" && [[ -f "$STATE_FILE" ]]; then
      source "$STATE_FILE"
      if [[ -n "${FEAT_DIR:-}" && -f "$FEAT_DIR/config/kibana.dev.yml" ]] && \
         grep -q "Remote ES" "$FEAT_DIR/config/kibana.dev.yml" 2>/dev/null; then
        if ! is_session_stale "$FEAT_DIR/config/kibana.dev.yml"; then
          up_to_date+=("kibana-feat")
        elif is_session_compatible "$FEAT_DIR"; then
          local feat_port
          feat_port=$(grep -E "^ *port:" "$FEAT_DIR/config/kibana.dev.yml" 2>/dev/null | head -1 | awk '{print $2}')
          generate_remote_kibana_dev_yml "$FEAT_DIR" "${feat_port:-$FEAT_KIBANA_PORT}"
          regenerated+=("kibana-feat")
        else
          local skip_ver_feat
          skip_ver_feat=$(get_kibana_version "$FEAT_DIR")
          skipped+=("kibana-feat (Kibana ${skip_ver_feat:-unknown})")
        fi
      fi
    fi

    # Check hotfix sessions
    # Note: declare locals before the loop — zsh prints values if `local` is
    # called again on an already-declared variable (second iteration onwards).
    local wt_dir wt_name wt_session_name wt_port wt_skip_ver
    for yml in "$WORKTREE_BASE"/*/config/kibana.dev.yml; do
      [[ -f "$yml" ]] || continue
      grep -q "Remote ES" "$yml" 2>/dev/null || continue
      wt_dir=$(dirname "$(dirname "$yml")")
      wt_name=$(basename "$wt_dir")
      wt_session_name="kibana-$(echo "$wt_name" | tr '.' '-')"
      # Skip feat worktree (already handled above)
      [[ -n "${FEAT_DIR:-}" && "$wt_dir" == "$FEAT_DIR" ]] && continue
      should_process "$wt_session_name" || continue
      if ! is_session_stale "$yml"; then
        up_to_date+=("$wt_session_name")
      elif is_session_compatible "$wt_dir"; then
        wt_port=$(grep -E "^ *port:" "$yml" 2>/dev/null | head -1 | awk '{print $2}')
        generate_remote_kibana_dev_yml "$wt_dir" "${wt_port}"
        regenerated+=("$wt_session_name")
      else
        wt_skip_ver=$(get_kibana_version "$wt_dir")
        skipped+=("$wt_session_name (Kibana ${wt_skip_ver:-unknown})")
      fi
    done

    if [[ ${#regenerated[@]} -gt 0 ]]; then
      echo ""
      echo "${GREEN}✓${NC} Regenerated kibana.dev.yml for remote sessions:"
      for s in "${regenerated[@]}"; do
        echo "  ${BLUE}↳${NC} $s"
      done
      echo ""
      echo "  Run ${GREEN}${DEV_START_CMD:-./dev-start.sh} restart <session>${NC} to pick up the new credentials."
    elif [[ -n "$session_filter" && ${#skipped[@]} -eq 0 && ${#up_to_date[@]} -eq 0 ]]; then
      echo ""
      echo "${YELLOW}⚠${NC}  No remote session matched '${session_filter}'."
      echo "  Is it currently using remote ES?  Check with: ${GREEN}${DEV_START_CMD:-./dev-start.sh} list${NC}"
    fi

    if [[ ${#skipped[@]} -gt 0 ]]; then
      echo ""
      echo "${YELLOW}⚠${NC}  Skipped sessions incompatible with new cluster (ES ${new_es_ver}):"
      for s in "${skipped[@]}"; do
        echo "  ${BLUE}↳${NC} $s"
      done
    fi

    if [[ ${#up_to_date[@]} -gt 0 && ${#regenerated[@]} -eq 0 && ${#skipped[@]} -eq 0 ]]; then
      echo ""
      echo "${GREEN}✓${NC} All remote sessions already point to this cluster."
    fi
  }

  # ── Health check: verify the remote ES cluster is actually reachable ──
  local es_host_url
  es_host_url=$(grep -E "^ *hosts:" "$REMOTE_ES_CONFIG" 2>/dev/null | head -1 | sed 's|.*hosts: *||' | tr -d '"' | tr -d ' ')

  if [[ -n "$es_host_url" ]]; then
    local es_http
    es_http=$(curl -s -o /dev/null -w "%{http_code}" "$es_host_url" --max-time 10 2>/dev/null)
    [[ -z "$es_http" ]] && es_http="000"

    # Some Elastic Cloud deployments return 503 for unauthenticated requests
    # instead of 401. Fall back to an authenticated request before giving up.
    if [[ "$es_http" != "200" && "$es_http" != "401" && "$es_http" != "000" ]]; then
      local es_user es_pass
      es_user=$(grep -E "^ *username:" "$REMOTE_ES_CONFIG" 2>/dev/null | head -1 | awk '{print $2}' | tr -d '"' | tr -d ' ')
      es_pass=$(grep -E "^ *password:" "$REMOTE_ES_CONFIG" 2>/dev/null | head -1 | awk '{print $2}' | tr -d '"' | tr -d ' ')
      if [[ -n "$es_user" && -n "$es_pass" ]]; then
        local es_http_auth
        es_http_auth=$(curl -s -o /dev/null -w "%{http_code}" -u "${es_user}:${es_pass}" "$es_host_url" --max-time 10 2>/dev/null)
        if [[ "$es_http_auth" == "200" ]]; then
          es_http="200"
        fi
      fi
    fi

    if [[ "$es_http" == "200" || "$es_http" == "401" ]]; then
      echo "${GREEN}✓${NC} Cluster health: reachable (HTTP $es_http)"

      # ── Version check: detect ES ↔ Kibana major.minor mismatch ──
      local es_version
      es_version=$(get_remote_es_version "$es_host_url" "$REMOTE_ES_CONFIG")
      if [[ -n "$es_version" ]]; then
        local es_mm kbn_version kbn_mm
        es_mm=$(major_minor "$es_version")
        kbn_version=$(get_kibana_version "$KIBANA_MAIN_DIR")
        kbn_mm=$(major_minor "$kbn_version")
        if [[ -n "$kbn_version" && -n "$es_mm" && "$es_mm" != "$kbn_mm" ]]; then
          # Check if ignoreVersionMismatch is enabled (in remote config or main session yml)
          local ignore_mismatch=false
          if grep -q "ignoreVersionMismatch.*true" "$REMOTE_ES_CONFIG" 2>/dev/null || \
             grep -q "ignoreVersionMismatch.*true" "$KIBANA_MAIN_DIR/config/kibana.dev.yml" 2>/dev/null; then
            ignore_mismatch=true
          fi
          if [[ "$ignore_mismatch" == true ]]; then
            echo "${BLUE}ℹ${NC}  Version note: ES ${es_version} ↔ Kibana ${kbn_version} (ignoreVersionMismatch enabled)"
          else
            echo ""
            handle_version_mismatch "$es_version" "$cluster_name" "$es_host_url"
          fi
        else
          echo "${GREEN}✓${NC} Version check: ES ${es_version} ↔ Kibana ${kbn_version:-unknown}"
        fi
      fi
    else
      if [[ "$es_http" == "000" ]]; then
        echo "${RED}✗${NC} Cluster health: ${RED}unreachable${NC} — $es_host_url"
      else
        echo "${YELLOW}⚠${NC}  Cluster health: ${YELLOW}unhealthy${NC} (HTTP $es_http) — $es_host_url"
      fi
      echo ""
      echo "  The cluster may be down or destroyed."
      echo "  Check with: ${GREEN}oblt-cli cluster list${NC}"
      echo "  Destroy:    ${GREEN}oblt-cli cluster destroy --cluster-name $cluster_name${NC}"
      echo "  Create new: ${GREEN}${DEV_START_CMD:-./dev-start.sh} renew${NC}  (after destroying the old one)"
    fi
  fi

  echo ""
  echo "${GREEN}Done!${NC} Use ${GREEN}--remote${NC} to connect:"
  echo "  ${GREEN}${DEV_START_CMD:-./dev-start.sh} switch <branch> --remote${NC}"
}
