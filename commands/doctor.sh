# ============================================================
#  doctor.sh
#  doctor: read-only setup check with a fix for each problem.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

# Read-only health check of the setup. One line per check; anything wrong comes with its fix.
# Exit code 1 if there is a problem (warnings alone do not fail).
cmd_doctor() {
  local problems=0 warnings=0
  _dr_ok()   { echo "  ${GREEN}✓${NC} $1"; }
  _dr_warn() { echo "  ${YELLOW}⚠${NC} $1"; [[ -n "${2:-}" ]] && echo "      fix: $2"; warnings=$((warnings + 1)); return 0; }
  _dr_fail() { echo "  ${RED}✗${NC} $1"; [[ -n "${2:-}" ]] && echo "      fix: $2"; problems=$((problems + 1)); return 0; }

  echo ""
  echo "${BOLD}Tools${NC}"
  if command -v tmux >/dev/null 2>&1; then
    _dr_ok "tmux $(tmux -V | awk '{print $2}')"
  else
    _dr_fail "tmux is not installed" "brew install tmux"
  fi
  if [[ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]]; then
    _dr_ok "nvm installed"
  else
    _dr_fail "nvm not found in ${NVM_DIR:-$HOME/.nvm}" "install nvm: https://github.com/nvm-sh/nvm"
  fi
  if command -v docker >/dev/null 2>&1; then
    if docker info >/dev/null 2>&1; then
      _dr_ok "Docker is running"
    else
      _dr_warn "Docker is installed but not running (Synthetics test data and serverless need it)" "start Docker Desktop or Rancher Desktop"
    fi
  else
    _dr_warn "docker not found on PATH (Synthetics test data and serverless need it)" "install Docker Desktop or Rancher Desktop"
  fi
  echo ""
  echo "${BOLD}Config${NC}"
  if [[ -f "$KIBANA_DEV_CONF" ]]; then
    _dr_ok "config file $KIBANA_DEV_CONF"
  else
    _dr_warn "no config file (defaults are used)" "${DEV_START_CMD:-./dev-start.sh} setup"
  fi
  if [[ -f "$TEMPLATE" ]]; then
    _dr_ok "template config/$(basename "$TEMPLATE")"
  else
    _dr_fail "template $TEMPLATE is missing" "cp ${TEMPLATE}.example $TEMPLATE"
  fi

  echo ""
  echo "${BOLD}Kibana checkout${NC}"
  if [[ ! -d "$KIBANA_MAIN_DIR" ]]; then
    _dr_fail "Kibana folder not found: $KIBANA_MAIN_DIR" "clone it there, or set KIBANA_MAIN_DIR (or DEV_ROOT) in ~/.kibana-dev.conf"
  else
    if [[ "$(git -C "$KIBANA_MAIN_DIR" rev-parse --is-inside-work-tree 2>/dev/null)" != "true" ]]; then
      if [[ "$(git -C "$KIBANA_MAIN_DIR" rev-parse --is-bare-repository 2>/dev/null)" == "true" ]]; then
        _dr_fail "$KIBANA_MAIN_DIR is flagged as a bare repository (Kibana's bootstrap fails with 'must be run in a work tree')" "git -C $KIBANA_MAIN_DIR config core.bare false"
      else
        _dr_fail "$KIBANA_MAIN_DIR is not a git repository" "clone Kibana there, or point KIBANA_MAIN_DIR (or DEV_ROOT) in ~/.kibana-dev.conf at your clone"
      fi
    else
      _dr_ok "Kibana folder is a git work tree ($KIBANA_MAIN_DIR)"
    fi
  fi
  if [[ -f "$STATE_FILE" ]]; then
    source "$STATE_FILE"
    if [[ -d "$FEAT_DIR" && "$(git -C "$FEAT_DIR" rev-parse --is-inside-work-tree 2>/dev/null)" == "true" ]]; then
      _dr_ok "feat worktree: $FEAT_BRANCH"
    else
      _dr_fail "feat worktree for $FEAT_BRANCH is missing: $FEAT_DIR" "${DEV_START_CMD:-./dev-start.sh} switch $FEAT_BRANCH"
    fi
  else
    _dr_warn "no feature branch yet" "${DEV_START_CMD:-./dev-start.sh} switch <your-branch>"
  fi

  # Node: each checkout asks for its own version in .nvmrc. kbn-start.sh installs a missing one
  # on the next start (nvm install), so a missing version is only a heads-up.
  local checkout_label checkout_dir want
  for checkout_label in kibana-feat kibana-main; do
    if [[ "$checkout_label" == "kibana-feat" ]]; then
      checkout_dir="${FEAT_DIR:-}"
    else
      [[ "$START_MAIN" == true ]] || tmux has-session -t "kibana-main" 2>/dev/null || continue
      checkout_dir="$KIBANA_MAIN_DIR"
    fi
    [[ -n "$checkout_dir" && -d "$checkout_dir" ]] || continue
    if [[ ! -s "$checkout_dir/.nvmrc" ]]; then
      _dr_warn "$checkout_label: no .nvmrc, so nvm cannot pick a Node version"
      continue
    fi
    want=$(tr -d ' \t\r\n' < "$checkout_dir/.nvmrc"); want="${want#v}"
    if [[ ! "$want" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      _dr_ok "$checkout_label wants Node $want (nvm resolves it on start)"
    elif [[ -d "${NVM_DIR:-$HOME/.nvm}/versions/node/v$want" ]]; then
      _dr_ok "$checkout_label: Node $want installed"
    else
      _dr_warn "$checkout_label: Node $want is not installed yet; the next start installs it (takes a minute)"
    fi
  done

  echo ""
  echo "${BOLD}Ports and hosts${NC}"
  local label kp ep host
  for label in feat main; do
    if [[ "$label" == "feat" ]]; then kp="$FEAT_KIBANA_PORT"; ep="$FEAT_ES_PORT"; host="$FEAT_HOST"
    else
      kp="$MAIN_KIBANA_PORT"; ep="$MAIN_ES_PORT"; host="$MAIN_HOST"
      if [[ "$START_MAIN" != true ]] && ! tmux has-session -t "kibana-main" 2>/dev/null; then
        _dr_ok "kibana-main is off (add --with-main or START_MAIN=true to use it)"
        continue
      fi
    fi
    if port_in_use "$kp" || port_in_use "$ep"; then
      if tmux has-session -t "kibana-$label" 2>/dev/null; then
        _dr_ok "kibana-$label running (Kibana :$kp, ES :$ep)"
      else
        _dr_warn "port $kp or $ep is in use, but there is no kibana-$label session: another process holds it" "lsof -i :$kp -i :$ep"
      fi
    else
      _dr_ok "kibana-$label ports free (Kibana :$kp, ES :$ep)"
    fi
    if [[ "$host" != "localhost" ]]; then
      if { command -v dscacheutil >/dev/null 2>&1 && dscacheutil -q host -a name "$host" 2>/dev/null | grep -q ip_address; } \
         || { command -v getent >/dev/null 2>&1 && getent hosts "$host" >/dev/null 2>&1; }; then
        _dr_ok "host $host resolves"
      else
        _dr_fail "host $host does not resolve" "echo \"127.0.0.1 $host\" | sudo tee -a /etc/hosts   (or remove $(echo "$label" | tr a-z A-Z)_HOST from ~/.kibana-dev.conf)"
      fi
    fi
  done

  echo ""
  echo "${BOLD}Disk${NC}"
  local probe="$ES_DATA_BASE" free_gb data_size
  [[ -d "$probe" ]] || probe="$HOME"
  free_gb=$(df -Pk "$probe" 2>/dev/null | awk 'NR==2 {printf "%d", $4 / 1048576}')
  if [[ -n "$free_gb" && "$free_gb" -lt 15 ]]; then
    _dr_warn "only ${free_gb} GB free next to $probe (a Kibana checkout plus ES snapshots need more)" "${DEV_START_CMD:-./dev-start.sh} clean --orphans, and docker image prune -a"
  else
    _dr_ok "${free_gb:-?} GB free"
  fi
  if [[ -d "$ES_DATA_BASE" ]]; then
    data_size=$(du -sh "$ES_DATA_BASE" 2>/dev/null | awk '{print $1}')
    _dr_ok "ES data folders use $data_size ($ES_DATA_BASE); ${DEV_START_CMD:-./dev-start.sh} clean --orphans removes unused ones"
  fi

  echo ""
  if [[ "$problems" -eq 0 && "$warnings" -eq 0 ]]; then
    echo "${GREEN}✓${NC} All good."
  else
    echo "${BOLD}$problems problem(s), $warnings warning(s).${NC}"
  fi
  echo ""
  [[ "$problems" -eq 0 ]]
}
