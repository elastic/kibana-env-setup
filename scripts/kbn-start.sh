#!/usr/bin/env bash
# ============================================================
#  kbn-start.sh — Bootstrap + start ES, then auto-launch Kibana
#                 once ES is ready.
#
#  Called automatically by dev-start.sh. Run from the LEFT pane
#  of a servers window. Kibana fires in the RIGHT pane once ES
#  reports ready.
#
#  USAGE:
#    kbn-start.sh [data-folder] [-E key=value ...]
#                 [--kibana-port N] [--es-port N] [--host hostname]
#
#  ENVIRONMENT:
#    KBN_EXTRA_ARGS  — extra flags appended to `yarn start` / `pnpm start`
#                      (package manager is auto-detected per worktree)
#                      (set in ~/.kibana-dev.conf to persist across launches)
#    ES_BIND_ALL     — "true" starts LOCAL ES with -E network.host=0.0.0.0 so the
#                      in-cluster minikube Agent can reach it via
#                      host.minikube.internal (heartbeat monitors on local ES).
#                      Exposes ES on your network — dev ES uses default creds.
#                      Ignored when remote ES is configured. Default: false.
#
#  EXAMPLES:
#    kbn-start.sh main-cluster --kibana-port 5602 --es-port 9201 --host localhost
#    kbn-start.sh feat-cluster --kibana-port 5601 --es-port 9200 --host localhost
#    kbn-start.sh slo-crash    --kibana-port 5603 --es-port 9202
#    KBN_EXTRA_ARGS="--mockIdpPlugin.enabled=false" kbn-start.sh main
# ============================================================
set -euo pipefail

# ── User config (same file as dev-start.sh) ──────────────
KIBANA_DEV_CONF="$HOME/.kibana-dev.conf"
[[ -f "$KIBANA_DEV_CONF" ]] && source "$KIBANA_DEV_CONF"

DEV_ROOT="${DEV_ROOT:-$HOME/Documents/Development}"   # same default as dev-start.sh
ES_DATA_BASE="${ES_DATA_BASE:-$DEV_ROOT/es_data}"
TRIGGER_STRING="succ kbn/es setup complete"

# ── DEFAULTS ──────────────────────────────────────────────
ES_DATA_FOLDER="main-cluster"
KIBANA_PORT=5601
ES_PORT=9200
KIBANA_HOST="localhost"
ES_FLAGS=""
KBN_EXTRA_ARGS="${KBN_EXTRA_ARGS:-}"
ES_BIND_ALL="${ES_BIND_ALL:-false}"
# ── END DEFAULTS ──────────────────────────────────────────

# ── ARGUMENT PARSING ──────────────────────────────────────
if [[ $# -gt 0 && "$1" != -* ]]; then
  ES_DATA_FOLDER="$1"
  shift
fi

while [[ $# -gt 0 ]]; do
  case "$1" in
    --kibana-port) KIBANA_PORT="$2";  shift 2 ;;
    --es-port)     ES_PORT="$2";      shift 2 ;;
    --host)        KIBANA_HOST="$2";  shift 2 ;;
    -E)
      if [[ $# -gt 1 ]]; then
        ES_FLAGS="$ES_FLAGS -E $2"; shift 2
      else
        echo "Error: -E requires a value" >&2; exit 1
      fi
      ;;
    *)
      echo "Error: Unknown argument '$1'" >&2
      echo "Usage: kbn-start.sh [data-folder] [-E key=value ...] [--kibana-port N] [--es-port N] [--host hostname]" >&2
      exit 1
      ;;
  esac
done

ES_DATA_PATH="$ES_DATA_BASE/$ES_DATA_FOLDER"
# Browser cookies are scoped by host, not port — instances on localhost:5601 and
# localhost:5607 would share the default "sid" cookie and log each other out.
# A per-port cookie name keeps the sessions independent.
KBN_COOKIE_ARG="--xpack.security.cookieName=sid-${KIBANA_PORT}"
LOGFILE="/tmp/es-${ES_DATA_FOLDER}.log"
ES_TRANSPORT_PORT=$((ES_PORT + 100))
# Serverless ES (kbn-es) always publishes 9202, 9300 and 9302 on the host. A stateful ES
# holding one of them as its transport port (e.g. kibana-feat: 9200 → 9300) would stop any
# serverless cluster from starting, so move transport out of the way in that case.
case "$ES_TRANSPORT_PORT" in
  9202|9300|9302) ES_TRANSPORT_PORT=$((ES_PORT + 1000)) ;;
esac
# ── END ARGUMENT PARSING ──────────────────────────────────


# ── TMUX PANE DETECTION ───────────────────────────────────
# $TMUX_PANE is set by tmux to the pane ID where this script is actually running.
# This is more reliable than display-message which reports the *focused* pane
# (which can differ from the executing pane when launched via tmux send-keys).
TMUX_CURRENT_PANE="${TMUX_PANE}"
TMUX_CURRENT_INDEX=$(tmux list-panes -t "$TMUX_CURRENT_PANE" -F '#{pane_id} #{pane_index}' | awk -v id="$TMUX_CURRENT_PANE" '$1 == id { print $2 }')

# Find the next pane (with a higher index) to use as the Kibana pane
TMUX_TARGET_PANE=$(tmux list-panes -t "$TMUX_CURRENT_PANE" -F '#{pane_index} #{pane_id}' | awk -v current="$TMUX_CURRENT_INDEX" '
  $1 > current {
    if (target == "" || $1 < best) { target = $2; best = $1 }
  }
  END { if (target != "") print target }
')

# Fallback: any pane that isn't the current one
if [[ -z "${TMUX_TARGET_PANE:-}" ]]; then
  TMUX_TARGET_PANE=$(tmux list-panes -t "$TMUX_CURRENT_PANE" -F '#{pane_id}' | awk -v current="$TMUX_CURRENT_PANE" '
    $1 != current { print $1; exit }
  ')
fi

# Last resort: use the current pane (single-pane window)
if [[ -z "${TMUX_TARGET_PANE:-}" ]]; then
  TMUX_TARGET_PANE="$TMUX_CURRENT_PANE"
fi
# ── END TMUX PANE DETECTION ───────────────────────────────


echo ""
echo "  ┌─────────────────────────────────────────────────────┐"
echo "  │  kbn-start                                          │"
echo "  │  ES     → http://localhost:${ES_PORT}                    │"
echo "  │  Kibana → http://${KIBANA_HOST}:${KIBANA_PORT}           │"
echo "  │  Data   → ${ES_DATA_PATH}     │"
echo "  └─────────────────────────────────────────────────────┘"
echo ""

echo "▶ Switching node version..."
export NVM_DIR="$HOME/.nvm"
[[ -s "$NVM_DIR/nvm.sh" ]] && source "$NVM_DIR/nvm.sh"
# `nvm install` reads .nvmrc, installs that version if it is missing (first start of a branch
# on a new Node), then uses it. When it is installed already it behaves like `nvm use`.
nvm install

# ── Package manager (yarn vs pnpm) ────────────────────────
# Newer Kibana branches (e.g. 9.5.x) use pnpm; older ones (e.g. 9.6.0 at the time
# of writing) still use yarn. Decide per worktree: pnpm when package.json declares
# "packageManager": "pnpm@..." or a pnpm-lock.yaml exists, otherwise yarn.
# (Same logic lives in dev-start.sh for the FTR windows — keep them in sync.)
PM="yarn"
if grep -qE '"packageManager" *: *"pnpm@' package.json 2>/dev/null || [[ -f pnpm-lock.yaml ]]; then
  PM="pnpm"
  # pnpm ships via Corepack; shims are per Node version, so enable it if missing.
  if ! command -v pnpm >/dev/null 2>&1; then
    echo "▶ pnpm not found — running corepack enable..."
    corepack enable
  fi
fi

echo "▶ Running ${PM} kbn bootstrap..."
${PM} kbn bootstrap

# ── Detect remote ES from kibana.dev.yml ──────────────────
KIBANA_DEV_YML="config/kibana.dev.yml"
USE_REMOTE_ES=false
if [[ -f "$KIBANA_DEV_YML" ]]; then
  # Match both formats:
  #   Template format:  elasticsearch.hosts:\n  - "http://..."
  #   oblt-cli format:  elasticsearch:\n  hosts: https://...
  ES_HOST_LINE=$(grep -E "^ *(- \"?|hosts: *)https?://" "$KIBANA_DEV_YML" 2>/dev/null \
    | grep -v "localhost" \
    | grep -v "127\.0\.0\.1" \
    | head -1 \
    | sed 's|^ *- *||; s|^ *hosts: *||' | tr -d '"' | tr -d ' ' || true)
  if [[ -n "$ES_HOST_LINE" ]]; then
    USE_REMOTE_ES=true
  fi
fi

# ── Detect serverless from kibana.dev.yml ─────────────────
# dev-start.sh --serverless[=oblt|security|es] writes a "# Serverless: <type>" marker.
# Serverless takes precedence over remote detection (its dev yml points at localhost).
SERVERLESS_TYPE=""
if [[ -f "$KIBANA_DEV_YML" ]]; then
  SERVERLESS_TYPE=$(sed -n 's/^# Serverless: *\([a-z]*\).*/\1/p' "$KIBANA_DEV_YML" | head -1)
fi

if [[ -n "$SERVERLESS_TYPE" ]]; then
  # `${PM} es serverless` runs ES in Docker; `${PM} serverless-<type>` runs Kibana.
  # (replaces the two manual tabs: `yarn es serverless --projectType oblt` + `yarn serverless-oblt`)
  if ! docker info >/dev/null 2>&1; then
    echo "Error: Docker is not running — serverless ES needs it. Start Docker Desktop or Rancher Desktop and re-run." >&2
    exit 1
  fi
  # Serverless ES is secured with fixed dev credentials; poll health with them (a bare
  # 401 would also mean "up", but 200 on _cluster/health means nodes have actually formed).
  SL_ES_USER="${SERVERLESS_ES_USER:-elastic_serverless}"
  SL_ES_PASS="${SERVERLESS_ES_PASS:-changeme}"
  # Serverless Kibana needs the mock IdP: `--mockIdpPlugin.enabled=false` (a common stateful
  # KBN_EXTRA_ARGS) makes it skip SAML/UIAM auto-config and die with
  # "`xpack.security.uiam.enabled` must be `true` on serverless deployments".
  if [[ "$KBN_EXTRA_ARGS" == *"--mockIdpPlugin.enabled=false"* ]]; then
    echo "⚠  Dropping --mockIdpPlugin.enabled=false from KBN_EXTRA_ARGS (serverless requires the mock IdP)."
    KBN_EXTRA_ARGS="${KBN_EXTRA_ARGS//--mockIdpPlugin.enabled=false/}"
  fi
  # ── One serverless ES at a time + no stale cluster for the readiness poll ──
  # Serverless ES uses fixed container names (es01…, uiam, uiam-cosmosdb), and
  # `es serverless --kill` removes them unconditionally. So:
  #  1. If serverless ES nodes are running on ANOTHER port, they belong to another
  #     session → refuse instead of taking its ES down (SERVERLESS_TAKEOVER=true overrides).
  #  2. Otherwise remove any leftovers (ours, or stopped ones) synchronously BEFORE the
  #     readiness poll starts, so the poll can't see the old cluster, launch Kibana against
  #     it, and then lose it to --kill.
  # ── Start lock: serialise check → cleanup → container creation across launches ──
  # The ownership check below only sees a RUNNING es01, so two launches at once could both
  # pass it before either cluster exists, and the later `--kill` would remove the first.
  # An atomic `mkdir` lock (macOS has no flock) is held from here until our es01 container
  # exists (released by the watcher below) or this script exits. A second launch waits,
  # then sees our es01 and is refused like any other. A lock whose holder died is taken over.
  SL_LOCK_DIR="${TMPDIR:-/tmp}/kbn-serverless-start.lock"
  SL_LOCK_WAIT="${SERVERLESS_LOCK_WAIT:-300}"   # seconds; image pulls can make starts slow
  sl_release_lock() {
    [[ "$(cat "$SL_LOCK_DIR/pid" 2>/dev/null || true)" == "$$" ]] && rm -rf "$SL_LOCK_DIR"
    return 0
  }
  sl_waited=0
  until mkdir "$SL_LOCK_DIR" 2>/dev/null; do
    sl_holder=$(cat "$SL_LOCK_DIR/pid" 2>/dev/null || true)
    if [[ -n "$sl_holder" ]] && ! kill -0 "$sl_holder" 2>/dev/null; then
      rm -rf "$SL_LOCK_DIR"; continue                      # stale: holder is gone
    fi
    if (( sl_waited == 0 )); then
      echo "⏳ Another serverless start is in progress (pid ${sl_holder:-?}) — waiting for it..."
    fi
    if (( sl_waited >= SL_LOCK_WAIT )); then
      echo "Error: another serverless start (pid ${sl_holder:-?}) still holds $SL_LOCK_DIR after ${SL_LOCK_WAIT}s." >&2
      echo "       Only one serverless session can run at a time. If nothing is starting, remove that folder and retry." >&2
      exit 1
    fi
    sleep 2; sl_waited=$((sl_waited + 2))
  done
  echo "$$" > "$SL_LOCK_DIR/pid"

  # ── Owner token: which kbn-start is running serverless ES right now ──
  # The lock above only lasts until es01 exists, and the es01 check below can't tell
  # "a cluster this session left behind" from "this session's start that is still
  # running" (same ES port). So the running launch records "<pid> <es-port>" for its
  # whole lifetime. Another live pid → another launch is active (same or other session)
  # → refuse. `restart` stops the old kbn-start (Ctrl-C) first, and a dead pid is ignored,
  # so intentional restarts still work. SERVERLESS_TAKEOVER=true overrides.
  SL_OWNER_FILE="${TMPDIR:-/tmp}/kbn-serverless-owner"
  sl_tok_pid="" sl_tok_port=""
  [[ -f "$SL_OWNER_FILE" ]] && { read -r sl_tok_pid sl_tok_port < "$SL_OWNER_FILE" || true; }
  if [[ -n "${sl_tok_pid:-}" && "$sl_tok_pid" != "$$" ]] && kill -0 "$sl_tok_pid" 2>/dev/null \
     && [[ "${SERVERLESS_TAKEOVER:-false}" != true ]]; then
    echo "Error: another kbn-start (pid ${sl_tok_pid}) is already running serverless ES for ES port ${sl_tok_port:-?}." >&2
    if [[ "${sl_tok_port:-}" == "$ES_PORT" ]]; then
      echo "       That's this session — stop it first (Ctrl-C in its ES pane, or dev-start.sh restart)." >&2
    else
      echo "       Stop that session first, or re-run with SERVERLESS_TAKEOVER=true." >&2
    fi
    sl_release_lock
    exit 1
  fi
  echo "$$ $ES_PORT" > "$SL_OWNER_FILE"
  sl_on_exit() {
    sl_release_lock
    # Only clear the token if it's still ours (a takeover may have replaced it)
    [[ "$(cut -d' ' -f1 "$SL_OWNER_FILE" 2>/dev/null || true)" == "$$" ]] && rm -f "$SL_OWNER_FILE"
    return 0
  }
  trap sl_on_exit EXIT

  # Owner = es01's http.port (kbn-es sets it from --port; default 9200). Don't use the
  # published ports: es01/es02 also always publish 9300/9202/9302, whatever --port is.
  SL_OWNER_PORT=""
  if [[ -n "$(docker ps -q --filter "name=^es01$" 2>/dev/null || true)" ]]; then
    SL_OWNER_PORT=$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' es01 2>/dev/null \
      | sed -n 's/^http\.port=//p' | head -1 || true)
    SL_OWNER_PORT="${SL_OWNER_PORT:-9200}"
  fi
  if [[ -n "$SL_OWNER_PORT" && "$SL_OWNER_PORT" != "$ES_PORT" && "${SERVERLESS_TAKEOVER:-false}" != true ]]; then
    echo "Error: serverless ES is already running for another session (ES port ${SL_OWNER_PORT})." >&2
    echo "       Only one serverless session can run at a time (fixed Docker container names)." >&2
    echo "       Stop it first (dev-start.sh kill/restart that session), or re-run with" >&2
    echo "       SERVERLESS_TAKEOVER=true to stop it and start this one." >&2
    exit 1
  fi
  # Takeover: the old owner's Kibana would keep running against an ES that's about to
  # disappear (status shows it as "starting" forever). Find it by the ES URL that
  # kbn-start.sh passed it, and stop it the same way `restart` does (by Kibana port).
  if [[ -n "$SL_OWNER_PORT" && "$SL_OWNER_PORT" != "$ES_PORT" ]]; then
    SL_OLD_KBN_PORT=$(ps -axo command= 2>/dev/null \
      | grep -- "--elasticsearch.hosts=https://localhost:${SL_OWNER_PORT}" | grep -v grep \
      | grep -o -- '--port=[0-9]*' | head -1 | cut -d= -f2 || true)
    echo "⚠  SERVERLESS_TAKEOVER: stopping the serverless cluster of the session on ES port ${SL_OWNER_PORT}."
    if [[ -n "$SL_OLD_KBN_PORT" && "$SL_OLD_KBN_PORT" != "$KIBANA_PORT" ]]; then
      echo "   Also stopping its Kibana on :${SL_OLD_KBN_PORT} (it can't work without that ES)."
      lsof -ti ":${SL_OLD_KBN_PORT}" -sTCP:LISTEN 2>/dev/null | xargs kill 2>/dev/null || true
    fi
    echo "   That tmux session stays open — kill it with dev-start.sh kill <branch> when done."
  fi
  SL_LEFTOVERS=$(docker ps -aq --filter "name=^es0[0-9]$" --filter "name=^uiam$" --filter "name=^uiam-cosmosdb$" 2>/dev/null || true)
  if [[ -n "$SL_LEFTOVERS" ]]; then
    echo "⚠  Removing leftover serverless ES containers before start..."
    # shellcheck disable=SC2086
    docker rm -f $SL_LEFTOVERS >/dev/null 2>&1 || true
  fi

  echo "▶ Serverless (${SERVERLESS_TYPE}) — starting Docker ES... (Kibana will auto-start once ES is ready)"
  echo "  First run pulls the serverless ES image — this can take several minutes."
  # Release the start lock once OUR es01 exists (owner = our ES port): from then on, other
  # launches see it and are refused. ($$ in a subshell is still this script's pid.)
  (
    for _ in $(seq 1 600); do
      sl_now=$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' es01 2>/dev/null \
        | sed -n 's/^http\.port=//p' | head -1 || true)
      if [[ "${sl_now:-}" == "$ES_PORT" || ( -z "${sl_now:-}" && "$ES_PORT" == 9200 && -n "$(docker ps -q --filter "name=^es01$" 2>/dev/null || true)" ) ]]; then
        break
      fi
      sleep 2
    done
    sl_release_lock
  ) &
  (
    for _ in $(seq 1 600); do
      # Serverless ES serves HTTPS with a dev certificate → https + -k
      code=$(curl -sk -o /dev/null -w "%{http_code}" -u "${SL_ES_USER}:${SL_ES_PASS}" \
        "https://localhost:${ES_PORT}/_cluster/health?wait_for_status=yellow&timeout=1s" --max-time 3 2>/dev/null || true)
      if [[ "$code" == "200" ]]; then
        tmux send-keys -t "$TMUX_TARGET_PANE" \
          "export NVM_DIR=\"\$HOME/.nvm\" && [[ -s \"\$NVM_DIR/nvm.sh\" ]] && source \"\$NVM_DIR/nvm.sh\" && nvm use" \
          C-m
        sleep 2
        # No per-port cookie flag here, although serverless Kibana accepts xpack.security.cookieName:
        # every start recreates the UIAM state (es serverless --kill), so a fixed name goes stale just
        # like "sid", and a per-start name would pile up ignored cookies until the headers are too big.
        # The stale cookie makes login fail with a 400, so say how to get past it instead.
        tmux send-keys -t "$TMUX_TARGET_PANE" \
          "echo \"Tip: login fails with a 400 (AUTHENTICATION.USER)? Clear the localhost cookies or use a private window.\"" \
          C-m
        tmux send-keys -t "$TMUX_TARGET_PANE" \
          "${PM} serverless-${SERVERLESS_TYPE} --no-base-path --host=${KIBANA_HOST} --port=${KIBANA_PORT} --elasticsearch.hosts=https://localhost:${ES_PORT} ${KBN_EXTRA_ARGS}" \
          C-m
        break
      fi
      sleep 3
    done
  ) &

  # `es serverless --projectType` uses long names; the Kibana script suffix (serverless-<type>)
  # uses the short ones. Older branches accepted "oblt" for ES too — override if needed:
  #   SERVERLESS_ES_PROJECT_TYPE=oblt in ~/.kibana-dev.conf
  case "$SERVERLESS_TYPE" in
    oblt) SL_ES_PROJECT_TYPE="observability" ;;
    es)   SL_ES_PROJECT_TYPE="elasticsearch" ;;
    *)    SL_ES_PROJECT_TYPE="$SERVERLESS_TYPE" ;;
  esac
  SL_ES_PROJECT_TYPE="${SERVERLESS_ES_PROJECT_TYPE:-$SL_ES_PROJECT_TYPE}"

  # UIAM token expiration: `es serverless` declares --uiam-ephemeral-token-expiration as a string
  # option, so getopts fills "" when it isn't passed and the range check fails with
  # "expiration []" (UIAM is on by default → every start). Pass UIAM's own default (PT5M).
  # Override with SERVERLESS_UIAM_TOKEN_EXPIRATION=<ISO-8601 duration> in ~/.kibana-dev.conf;
  # set it to an empty string to omit the flag (e.g. once Kibana fixes the default).
  SL_UIAM_EXP="${SERVERLESS_UIAM_TOKEN_EXPIRATION-PT5M}"
  SL_UIAM_ARGS=()
  [[ -n "$SL_UIAM_EXP" ]] && SL_UIAM_ARGS=(--uiam-ephemeral-token-expiration="$SL_UIAM_EXP")

  # --kill: `es serverless` refuses to start while containers from an earlier run exist.
  # Leftovers were already removed above (and another session's ES was refused), so this
  # is only a safety net for containers that appeared in between.
  ${PM} es serverless \
    --kill \
    --projectType "${SL_ES_PROJECT_TYPE}" \
    --port "${ES_PORT}" \
    ${SL_UIAM_ARGS[@]+"${SL_UIAM_ARGS[@]}"} \
    2>&1 | tee "$LOGFILE"   # no -a: serverless nodes are chatty and nothing reads this log (readiness polls HTTP)
elif [[ "$USE_REMOTE_ES" == true ]]; then
  echo "▶ Remote ES detected: ${ES_HOST_LINE}"
  echo "  Skipping local ES — starting Kibana directly..."
  echo ""
  tmux send-keys -t "$TMUX_TARGET_PANE" \
    "export NVM_DIR=\"\$HOME/.nvm\" && [[ -s \"\$NVM_DIR/nvm.sh\" ]] && source \"\$NVM_DIR/nvm.sh\" && nvm use" \
    C-m
  sleep 2
  tmux send-keys -t "$TMUX_TARGET_PANE" \
    "${PM} start --no-base-path --host=${KIBANA_HOST} --port=${KIBANA_PORT} ${KBN_COOKIE_ARG} ${KBN_EXTRA_ARGS}" \
    C-m
  echo "✅  Kibana starting on http://${KIBANA_HOST}:${KIBANA_PORT} → ES: ${ES_HOST_LINE}"
  echo "    (ES host is configured in ${KIBANA_DEV_YML})"
else
  echo "▶ Starting local ES... (Kibana will auto-start once ES is ready)"
  # Opt-in (ES_BIND_ALL=true): bind ES beyond loopback so the minikube Agent can reach it.
  # An explicit -E network.host=... from the command line wins.
  if [[ "$ES_BIND_ALL" == true && "$ES_FLAGS" != *"network.host="* ]]; then
    ES_FLAGS="$ES_FLAGS -E network.host=0.0.0.0"
    echo "⚠  ES_BIND_ALL=true — ES bound to 0.0.0.0 (reachable from your network)."
  fi
  (
    tail -n 0 -F "$LOGFILE" | while read -r line; do
      if [[ "$line" == *"$TRIGGER_STRING"* ]]; then
        tmux send-keys -t "$TMUX_TARGET_PANE" \
          "export NVM_DIR=\"\$HOME/.nvm\" && [[ -s \"\$NVM_DIR/nvm.sh\" ]] && source \"\$NVM_DIR/nvm.sh\" && nvm use" \
          C-m
        sleep 2
        tmux send-keys -t "$TMUX_TARGET_PANE" \
          "${PM} start --no-base-path --host=${KIBANA_HOST} --port=${KIBANA_PORT} --elasticsearch.hosts=http://localhost:${ES_PORT} ${KBN_COOKIE_ARG} ${KBN_EXTRA_ARGS}" \
          C-m
        break
      fi
    done
  ) &

  ${PM} es snapshot \
    --license trial \
    -E node.name="${ES_DATA_FOLDER}" \
    -E http.port="${ES_PORT}" \
    -E transport.port="${ES_TRANSPORT_PORT}" \
    -E discovery.type=single-node \
    -E path.data="${ES_DATA_PATH}" \
    ${ES_FLAGS} \
    2>&1 | tee -a "$LOGFILE"
fi
