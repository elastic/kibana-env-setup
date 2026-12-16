# ============================================================
#  docker.sh
#  Docker cleanup helpers: Fleet Server / Agent containers and serverless ES containers.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

# Serverless ES runs as Docker containers (es01..es03, plus uiam / uiam-cosmosdb helpers
# seen on recent branches), NOT a process owned by the pane — never `lsof | kill` its
# port, that would hit Docker's port proxy.
# $1 (optional) = ES port of the session doing the cleanup. When given, a cluster that is
# running for ANOTHER session (owner = es01's http.port) is left alone, so killing or
# restarting a serverless session that never got the cluster can't take it down.
remove_serverless_es_containers() {
  command -v docker >/dev/null 2>&1 || return 0
  local es_port="${1:-}" owner
  if [[ -n "$es_port" ]]; then
    owner=$(serverless_es_owner_port)
    if [[ -n "$owner" && "$owner" != "$es_port" ]]; then
      echo "${YELLOW}⚠${NC} Serverless ES belongs to another session (ES port $owner) — leaving it running."
      return 0
    fi
  fi
  local ids
  ids=$(docker ps -aq --filter "name=^es0[0-9]$" --filter "name=^uiam$" --filter "name=^uiam-cosmosdb$" 2>/dev/null)
  [[ -z "$ids" ]] && return 0
  echo "$ids" | xargs docker rm -f >/dev/null 2>&1 && echo "${GREEN}✓${NC} Removed serverless ES containers"
}

# ES port of the session that owns the RUNNING serverless cluster (empty = none running).
# Read from es01's http.port env (kbn-es sets it from --port; default 9200). The published
# ports can't be used: es01/es02 always also publish 9300/9202/9302, whatever --port is.
serverless_es_owner_port() {
  command -v docker >/dev/null 2>&1 || return 0
  [[ -z "$(docker ps -q --filter "name=^es01$" 2>/dev/null)" ]] && return 0
  local p
  p=$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' es01 2>/dev/null \
    | sed -n 's/^http\.port=//p' | head -1)
  echo "${p:-9200}"
}

# Refuse to start a serverless session while another session's serverless ES is running:
# the fixed container names mean `es serverless --kill` would take that session's ES down.
# $1 = ES port the new session will use. SERVERLESS_TAKEOVER=true skips the check.
# (kbn-start.sh repeats this check at ES start, which also covers restart/recover.)
ensure_no_other_serverless_es() {
  local es_port="$1" owner
  [[ "${SERVERLESS_TAKEOVER:-false}" == true ]] && return 0
  owner=$(serverless_es_owner_port)
  [[ -z "$owner" || "$owner" == "$es_port" ]] && return 0
  echo "${RED}Error:${NC} serverless ES is already running for another session (ES port $owner)."
  echo "  Only one serverless session at a time (fixed Docker container names)."
  echo "  Kill or restart that session without --serverless first, or re-run with ${GREEN}SERVERLESS_TAKEOVER=true${NC}."
  return 1
}

# Stop (not remove) the running Synthetics Fleet Server / Agent containers of a worktree, so they
# do not keep running against a Kibana and ES that are down. They stay, so starting again is
# `run-data synthetics`, which repairs and reuses them. kill and clean remove them.
# $1 worktree dir
stop_fleet_containers() {
  local dir="$1" port names
  command -v docker >/dev/null 2>&1 || return 0
  port=$(grep -E "^ *port:" "$dir/config/kibana.dev.yml" 2>/dev/null | head -1 | awk '{print $2}')
  [[ -z "$port" ]] && return 0
  # fleet-server-<port>, elastic-agent-<port>, and per-space agents elastic-agent-<space>-<port>
  names=$(docker ps --format '{{.Names}}' 2>/dev/null | grep -E "^(fleet-server|elastic-agent)(-[a-z0-9_-]+)?-${port}$")
  [[ -z "$names" ]] && return 0
  # Unquoted on purpose: one argument per container name (word splitting of a command substitution).
  if docker stop $(echo "$names" | tr '\n' ' ') >/dev/null 2>&1; then
    echo "${GREEN}✓${NC} Stopped the Synthetics Fleet Server and Agent for :$port (kept, not removed)."
    echo "  Start them again with ${GREEN}${RUN_DATA:-run-data} synthetics${NC}."
  fi
}

# Remove the persistent synthetics Fleet Server / Agent containers that
# `run-data synthetics` started for a worktree (fleet-server-<port> / elastic-agent-<port>).
# They use --restart unless-stopped, so they would otherwise outlive the worktree.
remove_fleet_containers() {
  local dir="$1" port
  command -v docker >/dev/null 2>&1 || return 0
  port=$(grep -E "^ *port:" "$dir/config/kibana.dev.yml" 2>/dev/null | head -1 | awk '{print $2}')
  [[ -z "$port" ]] && return 0
  # Also the per-space agents (`run-data synthetics --space <id>` → elastic-agent-<id>-<port>)
  local space_agents
  space_agents=$(docker ps -a --format '{{.Names}}' 2>/dev/null | grep -E "^elastic-agent-[a-z0-9_-]+-${port}$")
  if docker rm -f "fleet-server-$port" "elastic-agent-$port" ${(f)space_agents} >/dev/null 2>&1; then
    echo "${GREEN}✓${NC} Removed Fleet Server/Agent containers for :$port"
  fi
}
