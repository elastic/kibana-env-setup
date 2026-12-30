#!/usr/bin/env bash
# ============================================================
#  test-port-listen.sh — lsof on a port must only match the process listening on it
#
#  Without -sTCP:LISTEN, lsof also lists clients connected to the port: a browser tab, or the
#  data hub polling Kibana. kill-by-port then killed them (and the wait loops never saw the
#  port empty), which left the hub's stop job stuck and the page stale.
# ============================================================

_SELF_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")")" && pwd)"
source "$_SELF_DIR/test-helpers.sh"

describe "lsof by port"

it "every lsof call that finds or kills by port is limited to listeners"
  # Lines that run lsof on a port (-ti :N / -i ":N"), not comments and not the doctor's printed hint.
  bad=$(grep -nE 'lsof +-t?i +"?:' "$PROJECT_DIR"/lib/*.sh "$PROJECT_DIR"/commands/*.sh "$PROJECT_DIR"/scripts/*.sh 2>/dev/null \
    | grep -vE '^[^:]+:[0-9]+: *#' \
    | grep -v 'sTCP:LISTEN' \
    | grep -v '_dr_warn')
  assert_eq "" "$bad" "these lsof calls also match clients of the port: $bad"

it "port_in_use is true for a listener"
  if ! command -v lsof >/dev/null 2>&1 || ! command -v python3 >/dev/null 2>&1; then
    echo "  (skipped: needs lsof and python3)"; pass
  else
    load_fn port_in_use
    port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
    python3 -c "
import socket, sys, time
s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(('127.0.0.1', $port)); s.listen(5); time.sleep(6)" &
    server=$!
    sleep 1
    port_in_use "$port"
    assert_exit_code 0 $?

    it "port_in_use is false when only a client is connected to the port"
    # A client (the hub, a browser) holds a connection after the server is gone: not "in use".
    kill "$server" 2>/dev/null; wait "$server" 2>/dev/null
    python3 -c "
import socket, time
srv = socket.socket(); srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(('127.0.0.1', $port)); srv.listen(1)
cli = socket.create_connection(('127.0.0.1', $port))
conn, _ = srv.accept()
srv.close()          # the listener is gone, both ends of the connection stay open
time.sleep(4)" &
    holder=$!
    sleep 1
    port_in_use "$port"
    assert_exit_code 1 $?
    kill "$holder" 2>/dev/null; wait "$holder" 2>/dev/null
  fi

print_summary
