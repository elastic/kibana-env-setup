#!/usr/bin/env bash
# Starts the data hub with Node 22.18 or newer. If this shell has an older Node, switch to the
# version in .nvmrc (24) with nvm, installing it first if needed. Run through `npm start`.
cd "$(dirname "${BASH_SOURCE[0]}")" || exit 1

node_ok() {
  local v major minor
  v=$(node -v 2>/dev/null) || return 1
  v="${v#v}"; major="${v%%.*}"; minor="${v#*.}"; minor="${minor%%.*}"
  [ "$major" -gt 22 ] || { [ "$major" -eq 22 ] && [ "$minor" -ge 18 ]; }
}

if ! node_ok; then
  echo "Node $(node -v 2>/dev/null || echo 'not found') is too old for the hub (needs 22.18 or newer). Switching with nvm..."
  unset npm_config_prefix   # nvm refuses to load while npm sets this
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  if [ ! -s "$NVM_DIR/nvm.sh" ]; then
    echo "nvm not found in $NVM_DIR. Install nvm (https://github.com/nvm-sh/nvm), or Node 22.18 or newer, and run again." >&2
    exit 1
  fi
  # shellcheck disable=SC1091
  . "$NVM_DIR/nvm.sh"
  nvm install   # reads .nvmrc, installs that Node if it is missing, then uses it
  if ! node_ok; then
    echo "Could not switch to Node 22.18 or newer (now: $(node -v 2>/dev/null || echo none))." >&2
    exit 1
  fi
fi

if [ -n "${HUB_DRY_RUN:-}" ]; then
  echo "Starting the hub with node $(node -v)"
  exit 0
fi
exec node server/main.ts "$@"
