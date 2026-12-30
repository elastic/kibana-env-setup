# ============================================================
#  config.sh
#  Settings: ~/.kibana-dev.conf first, then defaults (paths, ports, hosts, START_MAIN). DEV_START_DIR is set by dev-start.sh.
#  Only sets variables / defines functions; sourced by dev-start.sh.
# ============================================================

# User overrides — sourced first so they take precedence
KIBANA_DEV_CONF="$HOME/.kibana-dev.conf"
[[ -f "$KIBANA_DEV_CONF" ]] && source "$KIBANA_DEV_CONF"

# Paths (defaults apply only if not set by user config). DEV_ROOT is the one folder the
# defaults hang off; set it in ~/.kibana-dev.conf to move them all at once.
DEV_ROOT="${DEV_ROOT:-$HOME/Documents/Development}"
KIBANA_MAIN_DIR="${KIBANA_MAIN_DIR:-$DEV_ROOT/kibana}"
WORKTREE_BASE="${WORKTREE_BASE:-$DEV_ROOT/worktrees}"
ES_DATA_BASE="${ES_DATA_BASE:-$DEV_ROOT/es_data}"
STATE_FILE="${STATE_FILE:-$HOME/.kibana-dev-state}"
# Helper scripts live in scripts/ (the copy published by sync-skill.sh keeps them next to this file).
# $DEV_START_DIR is this script's real folder, also when it is started through a symlink.
SCRIPTS_DIR="$DEV_START_DIR/scripts"
[[ -d "$SCRIPTS_DIR" ]] || SCRIPTS_DIR="$DEV_START_DIR"
KBN_START="${KBN_START:-$SCRIPTS_DIR/kbn-start.sh}"
REMOTE_ES_CONFIG="${REMOTE_ES_CONFIG:-$HOME/.kibana-remote-es.yml}"
OBLT_CLUSTER_NAME="${OBLT_CLUSTER_NAME:-}"
# Use `edge-oblt` (not `edge-lite-oblt`) as the CCS remote: edge-oblt ships with
# preconfigured monitors, so the "Remote cluster" grouping / CCS flows have data
# out of the box. Override via OBLT_CLUSTER_CREATE_CMD if you need a lite cluster.
OBLT_CLUSTER_CREATE_CMD="${OBLT_CLUSTER_CREATE_CMD:-oblt-cli cluster create ccs --remote-cluster=edge-oblt}"

# Script-relative paths (always derived from install location, not configurable)
# Templates and examples live in config/. The copy published by sync-skill.sh keeps them next to the
# script, so fall back to that folder.
CONFIG_DIR="$DEV_START_DIR/config"
[[ -d "$CONFIG_DIR" ]] || CONFIG_DIR="$DEV_START_DIR"
TEMPLATE="$CONFIG_DIR/kibana.dev.yml.template"
# Installs from before the config/ folder keep their local template in the repo root (untracked, so a pull
# cannot move it). Use it until it is moved.
[[ -f "$TEMPLATE" || ! -f "$DEV_START_DIR/kibana.dev.yml.template" ]] || TEMPLATE="$DEV_START_DIR/kibana.dev.yml.template"
REMOTE_ES_EXAMPLE="$CONFIG_DIR/kibana-remote-es.yml.example"
CONF_EXAMPLE="$CONFIG_DIR/kibana-dev.conf.example"
RUN_CHECKS="$SCRIPTS_DIR/run-checks.sh"
RUN_DATA="$SCRIPTS_DIR/run-data.sh"

# kibana-main is optional: ./dev-start.sh starts it only with --with-main or START_MAIN=true.
START_MAIN="${START_MAIN:-false}"
# kibana-main — permanent, never changes
MAIN_KIBANA_PORT="${MAIN_KIBANA_PORT:-5602}"
MAIN_ES_PORT="${MAIN_ES_PORT:-9201}"
MAIN_HOST="${MAIN_HOST:-localhost}"   # set e.g. kibana-main.local if you add it to /etc/hosts
MAIN_DATA_FOLDER="${MAIN_DATA_FOLDER:-main-cluster}"

# kibana-feat — permanent slot, branch changes via `switch`
FEAT_KIBANA_PORT="${FEAT_KIBANA_PORT:-5601}"
FEAT_ES_PORT="${FEAT_ES_PORT:-9200}"
FEAT_HOST="${FEAT_HOST:-localhost}"   # set e.g. kibana-feat.local if you add it to /etc/hosts

# Hotfix sessions scan upward from these ports
HOTFIX_KIBANA_PORT_START="${HOTFIX_KIBANA_PORT_START:-5604}"
HOTFIX_ES_PORT_START="${HOTFIX_ES_PORT_START:-9203}"   # 9202 is skipped: serverless ES (es02) always publishes it
