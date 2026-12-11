# ============================================================
#  docker.sh
#  Docker cleanup helpers: Fleet Server / Agent containers and serverless ES containers.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

# Serverless ES runs as Docker containers (es01..es03, plus uiam / uiam-cosmosdb helpers
# seen on recent branches), NOT a process owned by the pane — never `lsof | kill` its
# port, that would hit Docker's port proxy.
remove_serverless_es_containers() {
  command -v docker >/dev/null 2>&1 || return 0
  local ids
  ids=$(docker ps -aq --filter "name=^es0[0-9]$" --filter "name=^uiam$" --filter "name=^uiam-cosmosdb$" 2>/dev/null)
  [[ -z "$ids" ]] && return 0
  echo "$ids" | xargs docker rm -f >/dev/null 2>&1 && echo "${GREEN}✓${NC} Removed serverless ES containers"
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
