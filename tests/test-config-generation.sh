#!/usr/bin/env bash
# ============================================================
#  test-config-generation.sh — tests for kibana.dev.yml generation
#
#  Tests both local (template-based) and remote (--remote flag)
#  config generation, including port substitution, server block
#  stripping, and correct YAML structure.
# ============================================================

# Resolve script dir (works in bash and zsh)
_SELF_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")")" && pwd)"
source "$_SELF_DIR/test-helpers.sh"

# ── Setup: source functions from dev-start.sh ─────────────
# We source just the functions we need, not the whole script
# (which would trigger the router at the bottom)
# Use the tracked example, not the gitignored local template (it holds secrets and may
# be missing or customised), so the tests behave the same on every machine and in CI.
TEMPLATE="$PROJECT_DIR/config/kibana.dev.yml.template.example"

# Colors needed by the functions
RED=$'\033[0;31m'
GREEN=$'\033[0;32m'
BLUE=$'\033[0;34m'
YELLOW=$'\033[1;33m'
BOLD=$'\033[1m'
NC=$'\033[0m'

# Extract functions from dev-start.sh
load_fn generate_kibana_dev_yml
load_fn generate_remote_kibana_dev_yml


# ══════════════════════════════════════════════════════════
#  LOCAL CONFIG GENERATION
# ══════════════════════════════════════════════════════════

describe "generate_kibana_dev_yml (local ES)"

it "generates kibana.dev.yml in the target directory"
  worktree="$TEST_DIR/worktree-local-1"
  mkdir -p "$worktree"
  generate_kibana_dev_yml "$worktree" 5601 9200 > /dev/null 2>&1
  assert_file_exists "$worktree/config/kibana.dev.yml"

it "substitutes Kibana port correctly"
  worktree="$TEST_DIR/worktree-local-2"
  mkdir -p "$worktree"
  generate_kibana_dev_yml "$worktree" 5603 9202 > /dev/null 2>&1
  port=$(grep -E "^ *port:" "$worktree/config/kibana.dev.yml" | head -1 | awk '{print $2}')
  assert_eq "5603" "$port"

it "substitutes ES port correctly"
  worktree="$TEST_DIR/worktree-local-3"
  mkdir -p "$worktree"
  generate_kibana_dev_yml "$worktree" 5601 9200 > /dev/null 2>&1
  assert_file_contains "$worktree/config/kibana.dev.yml" "http://localhost:9200"

it "does not leave any unreplaced placeholders"
  worktree="$TEST_DIR/worktree-local-4"
  mkdir -p "$worktree"
  generate_kibana_dev_yml "$worktree" 5601 9200 > /dev/null 2>&1
  assert_file_not_contains "$worktree/config/kibana.dev.yml" "__KIBANA_PORT__|__ES_PORT__|__FLEET_SERVER_PORT__"

it "sets elasticsearch.username to kibana"
  worktree="$TEST_DIR/worktree-local-6"
  mkdir -p "$worktree"
  generate_kibana_dev_yml "$worktree" 5601 9200 > /dev/null 2>&1
  assert_file_contains "$worktree/config/kibana.dev.yml" 'elasticsearch.username: "kibana"'

it "uses different ports for feat vs main"
  wt_feat="$TEST_DIR/worktree-feat"
  wt_main="$TEST_DIR/worktree-main"
  mkdir -p "$wt_feat" "$wt_main"
  generate_kibana_dev_yml "$wt_feat" 5601 9200 > /dev/null 2>&1
  generate_kibana_dev_yml "$wt_main" 5602 9201 > /dev/null 2>&1
  feat_port=$(grep -E "^ *port:" "$wt_feat/config/kibana.dev.yml" | head -1 | awk '{print $2}')
  main_port=$(grep -E "^ *port:" "$wt_main/config/kibana.dev.yml" | head -1 | awk '{print $2}')
  assert_eq "5601:5602" "$feat_port:$main_port" "feat should be 5601, main should be 5602"

it "includes Fleet configuration"
  worktree="$TEST_DIR/worktree-local-fleet"
  mkdir -p "$worktree"
  generate_kibana_dev_yml "$worktree" 5601 9200 > /dev/null 2>&1
  assert_file_contains "$worktree/config/kibana.dev.yml" "xpack.fleet.agentPolicies"


# ══════════════════════════════════════════════════════════
#  REMOTE CONFIG GENERATION
# ══════════════════════════════════════════════════════════

describe "generate_remote_kibana_dev_yml (remote ES)"

# Create a mock remote ES config
MOCK_REMOTE="$TEST_DIR/mock-remote-es.yml"
cat > "$MOCK_REMOTE" <<'REMOTE_EOF'
## Latest from 01/04/2026

elasticsearch:
  hosts: https://test-cluster.es.us-west2.gcp.elastic-cloud.com:443
  username: kibana_system_user
  password: test-password-123
  ssl:
    verificationMode: none

server:
  host: 0.0.0.0
  restrictInternalApis: false

monitoring.ui.logs.index: remote_cluster:filebeat-*,filebeat-*
xpack:
  encryptedSavedObjects:
    encryptionKey: test-encryption-key
  security:
    encryptionKey: test-security-key
REMOTE_EOF

# Point the function at our mock
REMOTE_ES_CONFIG="$MOCK_REMOTE"

it "generates kibana.dev.yml from remote config"
  worktree="$TEST_DIR/worktree-remote-1"
  mkdir -p "$worktree"
  generate_remote_kibana_dev_yml "$worktree" 5601 > /dev/null 2>&1
  assert_file_exists "$worktree/config/kibana.dev.yml"

it "sets the correct Kibana port"
  worktree="$TEST_DIR/worktree-remote-2"
  mkdir -p "$worktree"
  generate_remote_kibana_dev_yml "$worktree" 5601 > /dev/null 2>&1
  port=$(grep -E "^ *port:" "$worktree/config/kibana.dev.yml" | head -1 | awk '{print $2}')
  assert_eq "5601" "$port"

it "includes the remote ES host"
  worktree="$TEST_DIR/worktree-remote-3"
  mkdir -p "$worktree"
  generate_remote_kibana_dev_yml "$worktree" 5601 > /dev/null 2>&1
  assert_file_contains "$worktree/config/kibana.dev.yml" "test-cluster.es.us-west2.gcp.elastic-cloud.com"

it "includes the remote ES credentials (username + password)"
  worktree="$TEST_DIR/worktree-remote-4"
  mkdir -p "$worktree"
  generate_remote_kibana_dev_yml "$worktree" 5601 > /dev/null 2>&1
  assert_file_contains "$worktree/config/kibana.dev.yml" "kibana_system_user"
  # Also check password is present (same file, same generation)
  grep -q "test-password-123" "$worktree/config/kibana.dev.yml" || { fail "password not found in generated config"; }

it "strips the server: block from remote config"
  worktree="$TEST_DIR/worktree-remote-strip"
  mkdir -p "$worktree"
  generate_remote_kibana_dev_yml "$worktree" 5601 > /dev/null 2>&1
  # Should NOT contain the oblt-cli server block (host: 0.0.0.0)
  assert_file_not_contains "$worktree/config/kibana.dev.yml" "host: 0.0.0.0"

it "only has one server: block (the generated one)"
  worktree="$TEST_DIR/worktree-remote-oneserver"
  mkdir -p "$worktree"
  generate_remote_kibana_dev_yml "$worktree" 5601 > /dev/null 2>&1
  count=$(grep -c "^server:" "$worktree/config/kibana.dev.yml")
  assert_eq "1" "$count" "should have exactly one server: block"

it "preserves encryption keys from remote config"
  worktree="$TEST_DIR/worktree-remote-enc"
  mkdir -p "$worktree"
  generate_remote_kibana_dev_yml "$worktree" 5601 > /dev/null 2>&1
  assert_file_contains "$worktree/config/kibana.dev.yml" "test-encryption-key"

it "preserves monitoring config from remote"
  worktree="$TEST_DIR/worktree-remote-mon"
  mkdir -p "$worktree"
  generate_remote_kibana_dev_yml "$worktree" 5601 > /dev/null 2>&1
  assert_file_contains "$worktree/config/kibana.dev.yml" "monitoring.ui.logs.index"

it "does not include localhost ES references"
  worktree="$TEST_DIR/worktree-remote-nolocalhost"
  mkdir -p "$worktree"
  generate_remote_kibana_dev_yml "$worktree" 5601 > /dev/null 2>&1
  # The generated file should not have the template's localhost ES block
  assert_file_not_contains "$worktree/config/kibana.dev.yml" "http://localhost:9200"

it "fails gracefully when remote config file is missing"
  worktree="$TEST_DIR/worktree-remote-missing"
  mkdir -p "$worktree"
  old_config="$REMOTE_ES_CONFIG"
  REMOTE_ES_CONFIG="$TEST_DIR/nonexistent-file.yml"
  output=$(generate_remote_kibana_dev_yml "$worktree" 5601 2>&1) || true
  REMOTE_ES_CONFIG="$old_config"
  assert_contains "$output" "Remote ES config not found"


# ══════════════════════════════════════════════════════════
#  SWITCHING BETWEEN LOCAL AND REMOTE
# ══════════════════════════════════════════════════════════

describe "switching between local and remote"

it "local config replaces remote config cleanly"
  worktree="$TEST_DIR/worktree-switch-1"
  mkdir -p "$worktree"
  # Start with remote
  generate_remote_kibana_dev_yml "$worktree" 5601 > /dev/null 2>&1
  # Switch to local
  generate_kibana_dev_yml "$worktree" 5601 9200 > /dev/null 2>&1
  assert_file_not_contains "$worktree/config/kibana.dev.yml" "test-cluster.es.us-west2.gcp.elastic-cloud.com"

it "remote config replaces local config cleanly"
  worktree="$TEST_DIR/worktree-switch-2"
  mkdir -p "$worktree"
  # Start with local
  generate_kibana_dev_yml "$worktree" 5601 9200 > /dev/null 2>&1
  # Switch to remote
  generate_remote_kibana_dev_yml "$worktree" 5601 > /dev/null 2>&1
  assert_file_not_contains "$worktree/config/kibana.dev.yml" "http://localhost:9200"

it "port stays consistent after local→remote→local"
  worktree="$TEST_DIR/worktree-switch-3"
  mkdir -p "$worktree"
  generate_kibana_dev_yml "$worktree" 5601 9200 > /dev/null 2>&1
  generate_remote_kibana_dev_yml "$worktree" 5601 > /dev/null 2>&1
  generate_kibana_dev_yml "$worktree" 5601 9200 > /dev/null 2>&1
  port=$(grep -E "^ *port:" "$worktree/config/kibana.dev.yml" | head -1 | awk '{print $2}')
  assert_eq "5601" "$port"


# ══════════════════════════════════════════════════════════
#  SERVERLESS CONFIG (--serverless flag)
# ══════════════════════════════════════════════════════════

load_fn generate_serverless_kibana_dev_yml
load_fn get_serverless_type
load_fn parse_serverless_flag

describe "generate_serverless_kibana_dev_yml"

worktree="$TEST_DIR/worktree-serverless-1"
generate_serverless_kibana_dev_yml "$worktree" 5603 9202 security > /dev/null 2>&1
yml="$worktree/config/kibana.dev.yml"

it "writes ports in the format the restart/list/status greps expect, plus the type marker"
  port=$(grep -E "^ *port:" "$yml" | head -1 | awk '{print $2}')
  es_port=$(grep -E "^ *- \"?https?://localhost:" "$yml" | head -1 | sed 's|.*://localhost:||' | tr -d ' "')
  assert_eq "5603/9202/security" "$port/$es_port/$(get_serverless_type "$worktree")"

it "has only the Fleet host and output xpack keys (private location), on this instance's ports"
  keys=$(grep -E "^xpack\." "$yml" | sed 's/:.*//' | tr '\n' ' ')
  hosts=$(grep -E "host_urls:|^ *hosts:" "$yml" | sed "s/.*\['//; s/'\].*//" | tr '\n' ' ')
  assert_eq "xpack.fleet.fleetServerHosts xpack.fleet.outputs |http://host.docker.internal:8222 https://host.docker.internal:9202 " "$keys|$hosts"

it "writes no xpack keys for the es project type (no Fleet there)"
  worktree="$TEST_DIR/worktree-serverless-es"
  generate_serverless_kibana_dev_yml "$worktree" 5603 9202 es > /dev/null 2>&1
  assert_file_not_contains "$worktree/config/kibana.dev.yml" "^xpack\."

it "copies the xpack.actions.preconfigured block from the template, only that block"
  fake_template="$TEST_DIR/template-with-llm.yml"
  printf '%s\n' 'server:' '  port: __KIBANA_PORT__' '' 'xpack.actions.preconfigured:' '  fake-llm:' '    actionTypeId: .gen-ai' '    secrets:' '      apiKey: FAKE-KEY' '' '# next section' 'xpack.fleet.packages:' '  - name: fleet_server' > "$fake_template"
  worktree="$TEST_DIR/worktree-serverless-llm"
  saved_template="$TEMPLATE"; TEMPLATE="$fake_template"
  generate_serverless_kibana_dev_yml "$worktree" 5603 9202 es > "$TEST_DIR/llm-output.txt" 2>&1
  TEMPLATE="$saved_template"
  yml="$worktree/config/kibana.dev.yml"
  have_block=$(grep -c "fake-llm:" "$yml")
  other_keys=$(grep -c "xpack.fleet.packages\|next section" "$yml")
  assert_eq "1/0" "$have_block/$other_keys"

it "never prints the API key while copying the block"
  assert_file_not_contains "$TEST_DIR/llm-output.txt" "FAKE-KEY"

it "writes no LLM block when the template has none"
  worktree="$TEST_DIR/worktree-serverless-nollm"
  generate_serverless_kibana_dev_yml "$worktree" 5603 9202 es > /dev/null 2>&1
  assert_file_not_contains "$worktree/config/kibana.dev.yml" "xpack.actions"

it "get_serverless_type is empty for a stateful config"
  worktree="$TEST_DIR/worktree-serverless-2"
  generate_kibana_dev_yml "$worktree" 5601 9200 > /dev/null 2>&1
  assert_eq "" "$(get_serverless_type "$worktree")"

it "parse_serverless_flag defaults to oblt, accepts =type, rejects unknown"
  SERVERLESS_TYPE=""; parse_serverless_flag "--serverless"
  a="$SERVERLESS_TYPE"
  parse_serverless_flag "--serverless=es"
  b="$SERVERLESS_TYPE"
  parse_serverless_flag "--serverless=bogus" > /dev/null 2>&1; rc=$?
  assert_eq "oblt/es/1" "$a/$b/$rc"

load_fn ensure_no_other_serverless_es

it "ensure_no_other_serverless_es: allows none/own port, refuses another session's ES unless SERVERLESS_TAKEOVER"
  serverless_es_owner_port() { echo "$MOCK_OWNER"; }   # mock docker
  MOCK_OWNER="";     ensure_no_other_serverless_es 9200 > /dev/null 2>&1; r1=$?
  MOCK_OWNER="9200"; ensure_no_other_serverless_es 9200 > /dev/null 2>&1; r2=$?
  MOCK_OWNER="9200"; ensure_no_other_serverless_es 9202 > /dev/null 2>&1; r3=$?
  SERVERLESS_TAKEOVER=true ensure_no_other_serverless_es 9200 > /dev/null 2>&1; r4=$?
  assert_eq "0/0/1/0" "$r1/$r2/$r3/$r4"


# ── Print results ─────────────────────────────────────────
print_summary
