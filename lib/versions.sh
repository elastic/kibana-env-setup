# ============================================================
#  versions.sh
#  Version helpers: remote ES and Kibana versions, yarn vs pnpm.
#  Only defines functions; sourced by dev-start.sh.
# ============================================================

# Get the ES version from a remote cluster (authenticated request)
# Usage: get_remote_es_version <es_host_url> <remote_es_config_file>
# Prints the major.minor.patch version string, or empty on failure
get_remote_es_version() {
  local es_host_url="$1" config_file="$2"
  [[ -z "$es_host_url" || ! -f "$config_file" ]] && return

  local es_user es_pass
  es_user=$(grep -E "^ *username:" "$config_file" 2>/dev/null | head -1 | awk '{print $2}' | tr -d '"' | tr -d ' ')
  es_pass=$(grep -E "^ *password:" "$config_file" 2>/dev/null | head -1 | awk '{print $2}' | tr -d '"' | tr -d ' ')
  [[ -z "$es_user" || -z "$es_pass" ]] && return

  local response
  response=$(curl -s -u "${es_user}:${es_pass}" "$es_host_url" --max-time 10 2>/dev/null)
  [[ -z "$response" ]] && return

  echo "$response" | sed -n 's/.*"number" *: *"\([^"]*\)".*/\1/p' | head -1
}

# Get the local Kibana version from package.json
# Usage: get_kibana_version <kibana_dir>
# Prints the major.minor.patch version string, or empty on failure
get_kibana_version() {
  local dir="$1"
  local pkg="$dir/package.json"
  [[ ! -f "$pkg" ]] && return
  sed -n 's/.*"version" *: *"\([^"]*\)".*/\1/p' "$pkg" | head -1
}

# Detect which package manager a Kibana worktree uses (newer branches: pnpm, older: yarn).
# Usage: detect_pkg_manager <kibana_dir>   → prints "pnpm" or "yarn"
# Same logic as in kbn-start.sh — keep them in sync.
detect_pkg_manager() {
  local dir="$1"
  if grep -qE '"packageManager" *: *"pnpm@' "$dir/package.json" 2>/dev/null || [[ -f "$dir/pnpm-lock.yaml" ]]; then
    echo "pnpm"
  else
    echo "yarn"
  fi
}

# Extract major.minor from a version string (e.g. "9.5.0" → "9.5")
major_minor() {
  echo "${1%.*}"
}
