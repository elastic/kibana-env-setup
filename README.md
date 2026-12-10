# Kibana Dev Environment

Run Kibana locally with one command, keep several branches running side by side, and load realistic test data. It uses tmux (one terminal session per branch) and git worktrees (one folder per branch), and starts Elasticsearch and Kibana for you.

[📊 Visual workflow guide](https://elastic.github.io/kibana-env-setup/kibana-dev-workflow.html)

New here? Follow **Your first day** below. Everything after **Reference** is for when you need it.

---

## Your first day

### 1. Install the prerequisites

- [ ] **Kibana**: fork [elastic/kibana](https://github.com/elastic/kibana) and clone your fork.
  ```bash
  git clone https://github.com/<your-username>/kibana.git <kibana-dir>
  cd <kibana-dir>
  git remote add upstream https://github.com/elastic/kibana.git && git fetch upstream
  ```
  `<kibana-dir>` can be any folder; the setup wizard in step 2 asks for it.
- [ ] **Docker Desktop or Rancher Desktop**, running. Needed for Synthetics test data and serverless mode.
- [ ] **nvm**. The scripts run `nvm use`, which picks the Node version from each branch's `.nvmrc`.
- [ ] **tmux**: `brew install tmux`. The shortcuts in this README assume the `~/.tmux.conf` below (prefix **Ctrl-a**); with tmux's default config the prefix is Ctrl-b.
- [ ] `**/etc/hosts**` entries (required: the two main sessions start Kibana on these host names). Add them with:
  ```bash
  echo "127.0.0.1 kibana-main.local kibana-feat.local" | sudo tee -a /etc/hosts
  ```

- Optional: **oblt-cli** for [Remote ES](#remote-es-oblt-cli--elastic-cloud).

Suggested `~/.tmux.conf`

```bash
unbind-key C-b
set -g prefix C-a          # prefix is Ctrl-a
bind-key C-a send-prefix
set -g mouse on
set -g mode-keys vi
bind r source-file ~/.tmux.conf \; display-message "Reloaded!"
bind | split-window -h
bind - split-window -v
bind -T copy-mode-vi v send -X begin-selection
bind -T copy-mode-vi y send -X copy-pipe-and-cancel "pbcopy"
bind -T copy-mode-vi MouseDragEnd1Pane send -X copy-pipe-and-cancel "pbcopy"
```



### 2. Set up the scripts

Fork [elastic/kibana-env-setup](https://github.com/elastic/kibana-env-setup) on GitHub, like Kibana, then clone your fork:

```bash
git clone https://github.com/<your-username>/kibana-env-setup.git <env-setup-dir>
cd <env-setup-dir>
git remote add upstream https://github.com/elastic/kibana-env-setup.git
./dev-start.sh setup
```

The wizard asks for your Kibana repo path, worktrees folder and ports (press Enter to accept the defaults) and writes `~/.kibana-dev.conf`. Run `setup` again any time to change the answers; `kibana-dev.conf.example` lists every setting.

Commands below are run from `<env-setup-dir>`. To run them from any folder, add an alias:

```bash
echo 'alias kdev="<env-setup-dir>/dev-start.sh"' >> ~/.zshrc
source ~/.zshrc
kdev status
```

### 3. Start your first branch

```bash
./dev-start.sh switch feature/your-branch
```

This creates a worktree (its own folder) for the branch, writes its `config/kibana.dev.yml`, and opens the `kibana-feat` tmux session. Window 0 (`servers`) runs Elasticsearch on the left and Kibana on the right.

### 4. Open Kibana

- **URL:** `http://localhost:5601`
- **Login:** `elastic` / `changeme`
- **The first start takes a while:** it bootstraps the branch and downloads an Elasticsearch snapshot. Kibana is ready when its pane stops scrolling and the page loads. `./dev-start.sh status` pings ES and Kibana for every session.

### 5. Load test data

Open the [test data hub](#test-data-hub): pick what you are working on and it loads it for you, from a web page or from a chat inside Kibana.

```bash
cd <env-setup-dir>/hub && npm install && npm start   # then open http://localhost:7801/
```

### Stop and start again

- `Ctrl-a d` detaches: you leave tmux, everything keeps running.
- `./dev-start.sh` the next morning starts whatever is missing and attaches again.
- `./dev-start.sh kill-all` stops every Kibana session.

---

## Daily workflow

**Morning:**

```bash
./dev-start.sh
```

**Switch between sessions:**

```
Ctrl-a s  →  select kibana-main or kibana-feat
```

**Review a colleague's PR:**

```bash
./dev-start.sh new feat/colleague-branch
# when done:
./dev-start.sh kill colleague-branch
```

**Start a new feature:**

```bash
./dev-start.sh switch feature/new-feature
```

**End of day:**

```
Ctrl-a d   # detach — sessions keep running
```

---

## Key tmux shortcuts

With the suggested `~/.tmux.conf` (prefix Ctrl-a):

| Shortcut | Action |
|---|---|
| `Ctrl-a s` | Session switcher |
| `Ctrl-a w` | Window overview |
| `Ctrl-a d` | Detach |
| `Ctrl-a [` | Scroll / copy mode |
| `Ctrl-a 0-9` | Jump to window by number |
| `Ctrl-a \|` | Split pane vertically |
| `Ctrl-a -` | Split pane horizontally |

---

# Reference

## Commands

```bash
./dev-start.sh                            # start/attach all sessions
./dev-start.sh switch <branch>            # replace kibana-feat with a new branch (local ES)
./dev-start.sh switch <branch> --remote   # switch with remote ES (reads ~/.kibana-remote-es.yml)
./dev-start.sh new <branch>               # spin up a temporary session (PR review, hotfix)
./dev-start.sh new <branch> --full        # temporary session with full layout (checks + ftr)
./dev-start.sh new <branch> --remote      # temporary session with remote ES
./dev-start.sh new <branch> --full --remote  # full session + remote ES
./dev-start.sh switch <branch> --serverless  # serverless oblt (Docker ES + serverless Kibana); =security / =es for other project types
./dev-start.sh new <branch> --serverless     # temporary serverless session
./dev-start.sh sync                       # regenerate kibana.dev.yml from template (all sessions)
./dev-start.sh sync feat                  # regenerate for a specific session
./dev-start.sh sync main --remote         # switch kibana-main to remote ES
./dev-start.sh sync main --local          # switch kibana-main back to local ES
./dev-start.sh sync <branch>              # worktree with no kibana.dev.yml: generates one with fresh ports (then: restart <session>)
./dev-start.sh status                     # health check — ping ES + Kibana for all sessions
./dev-start.sh restart main               # restart ES + Kibana in kibana-main
./dev-start.sh restart feat               # restart ES + Kibana in kibana-feat
./dev-start.sh restart slo-crash          # restart a hotfix session
./dev-start.sh restart feat --no-watch    # one-off restart without file watcher (QA / FSEvents workaround)
./dev-start.sh clean                      # list ES data folders + sizes
./dev-start.sh clean main                 # delete ES data for kibana-main
./dev-start.sh clean feat                 # delete ES data for current feat branch
./dev-start.sh clean all                  # delete ALL ES data
./dev-start.sh renew                      # refresh remote ES creds (auto-creates cluster if gone)
./dev-start.sh renew --cluster-name <n>   # refresh with explicit cluster name
./dev-start.sh renew --session feat       # only update feat session (others keep current cluster)
./dev-start.sh setup                      # interactive config wizard (paths, ports, optional shortcuts)
./dev-start.sh kill <branch>              # kill session + remove worktree
./dev-start.sh kill-all                   # kill all kibana-* sessions
./dev-start.sh prune                      # remove orphaned worktrees (no active session)
./dev-start.sh list                       # show sessions, worktrees, port assignments, memory summary + warnings
./dev-start.sh attach <branch>            # attach to an existing temporary session
./dev-start.sh help                       # usage
```

### `switch` vs `new`

| Command | Use when |
|---|---|
| `switch <branch>` | Starting a new feature. Replaces `kibana-feat` — the new branch gets the default ports (5601/9200) automatically. |
| `new <branch>` | Need to run another branch alongside your current work — PR review, hotfix, testing a colleague's branch. |

Both commands auto-create the branch from `upstream/main` if it doesn't exist locally or on origin — no manual branch setup needed. For `switch`, the branch check happens before any session or worktree is torn down, so if it fails your current `kibana-feat` is left untouched.

---

## Port assignments

| Session | Kibana | ES | Host |
|---|---|---|---|
| `kibana-feat` | 5601 | 9200 | kibana-feat.local |
| `kibana-main` | 5602 | 9201 | kibana-main.local |
| `kibana-<branch>` | 5603+ (auto) | 9202+ (auto) | localhost |

`./dev-start.sh list` shows current port assignments and warns if any `kibana.dev.yml` has mismatched ports.

---

## Session layout

Each session has the same window structure:

| # | Window | Panes |
|---|---|---|
| 0 | servers | left: ES + bootstrap · right: Kibana (auto-started). Detects remote ES and skips local ES. |
| 1 | scripts | left: `run-data synthetics` · middle: `run-data slo` · right: `run-data apm` (synthtrace `simple_trace --live`) (pre-populated, press Enter to run) |
| 2 | git | single pane |
| 3 | editor | single pane |

Full sessions (`kibana-feat`, `kibana-main`, or `new --full`) also get:

| # | Window | Panes |
|---|---|---|
| 4 | checks | top-left: eslint · top-right: type check · bottom: jest |
| 5 | ftr | left: ftr server · right: ftr runner |

The `checks` window uses `run-checks.sh` — a helper script that scopes lint, type check, and jest to files/plugins changed on your branch (via `git merge-base HEAD upstream/main`). Press Enter in any pane to run that check.

---

## Kibana config template

`kibana.dev.yml.template` lives in this repo and is picked up automatically — no copying needed. When a session is created, the script generates a `config/kibana.dev.yml` in each worktree by replacing the `__KIBANA_PORT__` and `__ES_PORT__` placeholders with the correct values.

To customise defaults (credentials, Fleet config, remote ES, etc.), edit `kibana.dev.yml.template` in the repo directly.

To propagate template changes to all running sessions without tearing them down:

```bash
vim kibana.dev.yml.template          # add a logger, feature flag, etc.
./dev-start.sh sync                  # regenerate kibana.dev.yml in all worktrees
./dev-start.sh restart feat          # restart to pick up changes
```

> **Note on config regeneration:**
>
> - `switch` — always regenerates `kibana.dev.yml`. Without `--remote`, generates local ES config from template. With `--remote`, generates from `~/.kibana-remote-es.yml`. This means you can freely switch between local and remote by re-running `switch` with or without the flag.
> - `new` — if `kibana.dev.yml` already exists (e.g. from a previous run), it is left untouched and a warning is shown (unless `--remote` is passed, which always regenerates). Delete it and re-run if you want to regenerate from the template with fresh ports.
> - `dev-start.sh` (no args), `kibana-main` — only generates if the file doesn't exist. An existing config is always left untouched.
> - `dev-start.sh` (no args), `kibana-feat` — keeps the existing config if ports are correct. Regenerates automatically if ports are wrong.

---

## Remote ES (oblt-cli / Elastic Cloud)

Optional. Needs access to oblt-cli, Elastic's internal tool for test clusters.

Use the `--remote` flag to connect to a remote ES cluster instead of starting a local one:

```bash
./dev-start.sh switch <branch> --remote
./dev-start.sh new <branch> --remote
```

### Setup & renewal

The `renew` command pulls fresh credentials from oblt-cli and writes them to `~/.kibana-remote-es.yml` automatically:

```bash
./dev-start.sh renew                                  # auto-detects cluster from oblt-cli
./dev-start.sh renew --cluster-name edge-oblt         # explicit cluster name
./dev-start.sh renew --cluster-name edge-oblt --save  # also save the name for next time
./dev-start.sh renew --session feat                   # only update feat (others keep current cluster)
```

The cluster name is resolved in this order: `--cluster-name` flag → saved name in `~/.kibana-dev.conf` → auto-detected from `oblt-cli cluster list`.

If no cluster is found (e.g. it expired and was destroyed), `renew` offers to create a new one automatically using `oblt-cli cluster create`. The create command is configurable via `OBLT_CLUSTER_CREATE_CMD` in `~/.kibana-dev.conf` (defaults to `oblt-cli cluster create ccs --remote-cluster=edge-lite-oblt`). Cluster creation is async — you'll get a Slack notification when it's ready, then run `renew` again to fetch the credentials. The same offer appears if `renew` has a saved cluster name but fetching secrets fails (likely because the cluster was destroyed).

**Version mismatch detection:** After verifying reachability, `renew` queries the remote ES version and compares it against the local Kibana version (from `package.json`). If `elasticsearch.ignoreVersionMismatch: true` is set (which it is by default — see below), the mismatch is shown as an informational note since Kibana will work fine. If the flag is not set and the major.minor versions don't match, `renew` checks `oblt-cli cluster list` for other existing clusters and offers to switch to one. If no other clusters exist, it offers to destroy the old cluster and create a new one. If other sessions (hotfix worktrees) still match the old ES version, `renew` shows which sessions are affected and adjusts the options accordingly.

**ignoreVersionMismatch:** `generate_remote_kibana_dev_yml` automatically injects `elasticsearch.ignoreVersionMismatch: true`, `server.versioned.versionResolution: oldest`, and `server.oas.enabled: true` into every remote session's `kibana.dev.yml` if they're not already present in `~/.kibana-remote-es.yml`. This is necessary because oblt-cli clusters often run a different minor version than the Kibana branch under development.

By default, `renew` regenerates `kibana.dev.yml` for **all** compatible remote sessions. Use `--session <target>` to limit regeneration to a single session (`main`, `feat`, or a branch name) — other sessions keep their current cluster credentials. This is useful when you want different sessions pointing at different clusters (e.g. testing expired certificates, schema changes, or different ES versions). Sessions whose Kibana version doesn't match the new cluster's ES version are skipped automatically. After renewing, restart to pick up the new credentials:

```bash
./dev-start.sh renew
./dev-start.sh restart feat
```

**Manual alternative:** Copy `kibana-remote-es.yml.example` to `~/.kibana-remote-es.yml` and paste your oblt-cli output there. The `server:` block is automatically stripped and replaced with the correct port. Everything else is kept: ES connection, monitoring indices, APM sources, encryption keys, uptime config, uiSettings, etc.

### How it works

When `--remote` is passed, `dev-start.sh` generates `kibana.dev.yml` using the credentials from `~/.kibana-remote-es.yml` instead of the local ES template. `kbn-start.sh` auto-detects the remote URL and skips `yarn es snapshot` (`pnpm es snapshot` on pnpm branches), starting Kibana directly.

**yarn vs pnpm:** newer Kibana branches (e.g. 9.5.x) use pnpm, older ones still use yarn. `kbn-start.sh` picks the right one per worktree (pnpm if `package.json` declares `"packageManager": "pnpm@…"` or `pnpm-lock.yaml` exists) and runs `corepack enable` if `pnpm` isn't available for the active Node version.

**Per-port session cookie:** browser cookies are scoped by host, not port, so two instances on `localhost` (e.g. 5601 and 5607) would share Kibana's default `sid` cookie and log each other out. `kbn-start.sh` passes `--xpack.security.cookieName=sid-<kibana-port>` so every instance has its own session. Restart Kibana (and clear the old `sid` cookie once) after upgrading.

Without `--remote`, the default local ES setup is used. To switch between local and remote, just re-run `switch` with or without the flag — no manual config editing needed.

### Serverless (`--serverless[=oblt|security|es]`)

Replaces the two manual tabs (`yarn es serverless --projectType observability` + `yarn serverless-oblt`).

- `dev-start.sh` writes a minimal `kibana.dev.yml` (stateful-only `xpack.*` keys break serverless Kibana) with a `# Serverless: <type>` marker and an `https://localhost:<es-port>` host line. `kbn-start.sh` detects the marker, so `restart`, `recover`, `sync`, `list` and `status` need no extra flags.
- **Project types:** you pass `oblt|security|es`; `kbn-start.sh` maps them for the ES CLI (`oblt` → `observability`, `es` → `elasticsearch`, `security` unchanged) while Kibana keeps the short names (`yarn serverless-<type>`). Older branches that still expect `oblt` for ES: set `SERVERLESS_ES_PROJECT_TYPE=oblt` in `~/.kibana-dev.conf`.
- **ES runs in Docker over HTTPS** (dev certificate): the readiness poll and `status` use `https` + `-k` (creds `elastic_serverless`/`changeme`, override with `SERVERLESS_ES_USER`/`SERVERLESS_ES_PASS`). Kibana's own serverless dev mode sets the ES CA itself.
- **Startup:** checks Docker is running, runs `es serverless --kill ...` (stops leftover serverless containers — the CLI refuses to start otherwise), waits for `_cluster/health`, then starts `yarn serverless-<type>` in the right pane. The ES log is truncated on each start (the nodes are chatty).
- **Mock IdP / UIAM:** serverless Kibana needs the mock IdP. `--mockIdpPlugin.enabled=false` in `KBN_EXTRA_ARGS` makes it die with "`xpack.security.uiam.enabled` must be `true`", so `kbn-start.sh` drops that flag in serverless mode (with a warning).
- **UIAM token expiration:** `kbn-start.sh` passes `--uiam-ephemeral-token-expiration=PT5M` (UIAM's own default) to `es serverless`. Without it the CLI fails with "expiration []": the option is declared as a string, `getopts` fills `""` when unset, and the range check rejects it (still present on Kibana `main`). Override with `SERVERLESS_UIAM_TOKEN_EXPIRATION=<ISO-8601 duration>` in `~/.kibana-dev.conf`; set it empty to omit the flag once Kibana fixes it.
- **One serverless session at a time:** the Docker containers have fixed names (`es01`…, `uiam`, `uiam-cosmosdb`). `restart`, `kill` and `switch` remove them instead of killing the port (which would hit Docker).
- **Not passed in serverless mode:** the per-port cookie flag. `kibana-main` has no `--serverless` flag.
- **Memory:** serverless ES runs as Docker containers (2 ES nodes `es01`/`es02` plus `uiam` and `uiam-cosmosdb`, ~6 GB total in one measurement), and every Kibana dev instance runs its own optimizer. `dev-start.sh list` prints an approximate memory summary and warns above `MEM_WARN_GB` (default 16) of Kibana/ES node processes or `MEM_WARN_INSTANCES` (default 3) *running* Kibana instances (idle tmux sessions are shown but not counted; the figure is resident memory, so Activity Monitor can show more because macOS compresses/swaps). Fixes: stop idle sessions, `restart <s> --no-watch` for secondary ones, and check `docker stats --no-stream` to see which containers hold the memory (serverless ES heap is fixed at ~1.5 GB per node by `kbn-es`, so Docker Desktop's memory setting won't shrink the nodes — but macOS can show Docker at 3x the containers' real use because its VM keeps grown memory/cache; a cap of ~10–12 GB bounds that, and restarting Docker Desktop releases it). Symptoms of starvation: Fleet "Request timed out" retries and "Event loop utilization" warnings.

Both YAML formats are detected by `kbn-start.sh`:

- **Template format**: `elasticsearch.hosts:` → `- "http://..."`
- **oblt-cli format**: `elasticsearch:` → `hosts: https://...`

---

## Test data hub

The [data hub](hub/README.md) wraps `run-data` in ready-made **starter sets** (SLOs, APM, Synthetics) and failure scenarios. Pick what you are working on, run it, and open the result in Kibana. It works from a web page, from a chat inside Kibana (Agent Builder), and from Claude Code or Cursor.

```bash
cd hub && npm install && npm start    # needs Node 22.18 or newer; then open http://localhost:7801/
```

It needs `./dev-start.sh setup` done (it reads `~/.kibana-dev.conf`) and Kibana running in the worktree you pick. Details are in [hub/README.md](hub/README.md).

---

## Data ingestion (run-data.sh)

`run-data.sh` loads test data into the Kibana of **the worktree you are in**: it reads ports and credentials from that worktree's `config/kibana.dev.yml`. Run it from anywhere else and it stops with "Must be run from a Kibana repo directory".

You rarely type it: each session's `scripts` window has the commands ready (press Enter once Kibana is up; the script waits for it), and the [data hub](#test-data-hub) runs it for you. By hand, from the worktree:

```bash
cd <worktrees-dir>/<branch>
RD=<env-setup-dir>/run-data.sh
$RD slo                              # SLO data (fake_stack, via data_forge.js)
$RD apm                              # live APM traces (synthtrace simple_trace)
$RD synthetics                       # private location: Fleet Server + Elastic Agent in Docker
$RD synthetics monitors --minimal    # 4 monitors + mock results
$RD synthetics break <scenario>      # agent-offline | fleet-degraded; `fix <scenario>` undoes it
$RD fleet-reset                      # ⚠ wipes ALL Fleet state: monitors, locations, agents, policies
```

It works with local and remote ES. Data is always written as the `elastic` superuser, since service accounts like `kibana_system_user` can't write data indices.

More detail (other Kibana spaces, several Kibanas at once, remote-only monitors, what `synthetics` checks, Fleet reset): [kibana-dev-env/references/run-data.md](kibana-dev-env/references/run-data.md).

### Heartbeat / k8s autodiscovery monitors

**Heartbeat with multiple Kibanas:** the minikube Agent is named per instance (`elastic-agent-synthetics-<kibana-port>`, with its own manifest, ConfigMap, RBAC and ES API key), so two worktrees with separate ES clusters can both show heartbeat monitors. Service annotations are shared; `heartbeat reset` keeps them while another instance's Agent exists. The first `deploy` removes the old single fixed-name Agent.

`run-data synthetics heartbeat` sets up **read-only "heartbeat" monitors** — pings shipped straight to `synthetics-`* by an Elastic Agent running Kubernetes autodiscovery, with **no Kibana saved object** behind them. This is the input the Synthetics app's heartbeat-monitor surfacing consumes, so it's what you need to review/verify that feature.

**One-shot (recommended):** `up` runs the whole pipeline — starts minikube (if needed), deploys the OpenTelemetry demo (if the namespace is missing), deploys the Agent, annotates the Services, waits, and verifies:

```bash
# local ES
run-data synthetics heartbeat up

# remote / oblt-cli ES (superuser is `admin`, password in kibana.dev.yml's loginAssistanceMessage)
DATA_USERNAME=admin DATA_PASSWORD='<admin-pw>' run-data synthetics heartbeat up
```

> `up` reuses `DATA_USERNAME`/`DATA_PASSWORD` for the otel-demo deploy too (it exports them as `KIBANA_*`/`ELASTICSEARCH_*`), so one credential set drives everything. Override the post-annotate wait with `HB_WAIT=<seconds>` (default 75).

> **Local ES:** the in-cluster Agent can't reach `localhost` (that's the pod itself), so for a local ES host the script rewrites `localhost`/`127.0.0.1` to `host.minikube.internal` in the Agent manifest only. ES must also listen beyond loopback — add `ES_BIND_ALL=true` to `~/.kibana-dev.conf` once (`kbn-start.sh` then starts local ES with `-E network.host=0.0.0.0`; ignored with remote ES) and restart ES. This exposes dev ES (default creds) on your network. Otherwise the Agent logs `dial tcp …:9200: connection refused` and no pings land (check with `run-data synthetics heartbeat status`).

Autodiscovery needs *live* k8s Services to watch (which oblt-cli's indexed oteldemo data can't provide), which is why `up` deploys the demo into minikube.

**Individual steps** (if you'd rather drive it manually, or minikube + otel demo are already up):

```bash
run-data synthetics heartbeat deploy     # install synthetics pkg, create API key, deploy Agent to minikube
run-data synthetics heartbeat annotate   # annotate otel-demo Services → autodiscovered monitors start pinging
run-data synthetics heartbeat verify     # confirm synthetics-* pings landed (+ location/space fields; FRESH/STALE verdict)
run-data synthetics heartbeat break <s>  # inject a failure: dead-key (default) | agent-down | unannotate
run-data synthetics heartbeat fix <s>    # restore from a break scenario (same names)
run-data synthetics heartbeat clear      # delete only the ping data (monitors vanish from UI; Agent repopulates)
run-data synthetics heartbeat status     # show Agent pod + recent logs
run-data synthetics heartbeat reset      # full teardown: delete Agent, annotations, pings, and API key
```

Pings land within ~1 min of `annotate`. See `kibana-dev-env/references/heartbeat-autodiscovery.md` for the full runbook and troubleshooting (minikube stale kubeconfig, `otel_demo.js` 401s, etc.).

---

## Branch-scoped checks (run-checks.sh)

The checks window runs lint, type check, and jest scoped to files and plugins changed on your branch (compared to `upstream/main` via `git merge-base`). Each check is in its own pane — press Enter to run.

```bash
run-checks.sh lint       # eslint on changed .ts/.tsx/.js files
run-checks.sh typecheck  # tsc per changed plugin
run-checks.sh jest       # jest per changed plugin
```

---

## Starting fresh (clean ES data)

ES data is stored outside the Kibana repo, in the folder set as `ES_DATA_BASE` in `~/.kibana-dev.conf` — one subfolder per session (e.g. `main-cluster`, `slo-filters`). This avoids polluting git status.

To wipe a cluster and start fresh:

```bash
./dev-start.sh clean              # see what's there + sizes
./dev-start.sh clean main         # wipe kibana-main data
./dev-start.sh clean feat         # wipe current feat branch data
./dev-start.sh clean all          # wipe everything
```

Next time ES starts, it creates a fresh empty cluster automatically.

---

## Tests

The project includes a test suite that validates config generation, remote ES detection, credential parsing, argument parsing, and port assignment logic. Run it with:

```bash
./tests/run-tests.sh              # all tests
./tests/run-tests.sh config       # only config generation tests
./tests/run-tests.sh detection    # only ES detection tests
./tests/run-tests.sh run-data     # only run-data parsing tests
./tests/run-tests.sh arg          # only argument parsing tests
```

The tests use a lightweight bash framework (`tests/test-helpers.sh`) — no external dependencies. Each test file creates temporary directories, generates configs, and asserts expected behaviour. Safe to run at any time.

| Suite | What it covers |
|---|---|
| `test-config-generation` | Local + remote + serverless `kibana.dev.yml` generation, port substitution, placeholder removal, server block stripping, switching between local/remote |
| `test-es-detection` | Grep pattern matching for both YAML formats (template + oblt-cli), localhost/127.0.0.1 filtering, commented lines, edge cases |
| `test-run-data` | Credential parsing, remote detection, concurrency reduction, password defaults, synthetics guard |
| `test-arg-parsing` | `kbn-start.sh` flag parsing, `switch`/`new` flag parsing, port reservation logic |
| `test-clean` | ES data listing, deletion by name/alias, `clean all`, edge cases |
| `test-config-loading` | `~/.kibana-dev.conf` loading, defaults, full/partial overrides, empty config |
| `test-renew` | `renew` command: argument parsing, credential fetch (mocked oblt-cli), config saving, error handling, version mismatch detection |

---

## Known behaviours & gotchas

- **Branch names with dots** (e.g. `9.3`) — tmux can't use dots in session names. The script converts them to hyphens: `kibana-9-3`. The worktree folder keeps the original name.
- **Sessions survive terminal close** — tmux keeps everything running. Only a machine reboot kills sessions.
- **`list` only shows active sessions** — dead sessions are filtered out of the port assignments table automatically.
- **Remote ES: `kibana_system_user` can't write data** — `run-data.sh` uses the `elastic` superuser automatically (`elastic_serverless` on serverless worktrees). If you get 401 errors, verify the `elastic` user has the same password as your config.
- **encryptedSavedObjects errors with remote ES** — expected. Alerts from a different Kibana instance were encrypted with a different key. Harmless — new rules you create locally work fine.

## Design decisions & deliberate limits

Things that look like missing features but were left out on purpose. Add new entries here (date, decision, why, what it would take to lift it).

- **`--serverless` cannot be combined with `--remote`** *(Oct 2026)* — rejected with an error. `--remote` generates a stateful-style config from `~/.kibana-remote-es.yml` and `kbn-start.sh` launches `yarn start`; serverless launches `yarn serverless-<type>`. Accepting both would silently ignore one of them, and "serverless + remote" most likely means *a remote serverless project*, which needs its own handling. **To lift:** a generator combining remote host/credentials with the serverless marker, a `kbn-start.sh` path that skips Docker ES and runs `yarn serverless-<type>` against the remote host, and `renew`/`sync` leaving those worktrees alone. Also check that the stateful version-mismatch flags (`ignoreVersionMismatch` etc.) are valid on serverless Kibana, and how remote serverless credentials are issued.
- **`kibana-main` has no `--serverless` option** *(Oct 2026)* — `--serverless` exists only on `switch` and `new`. `kibana-main` is permanent and starts with every `dev-start.sh` run, and serverless ES uses fixed Docker container names (`es01`…, `uiam`, `uiam-cosmosdb`), so a serverless main would block serverless in every other session. **To lift:** `sync main --serverless[=type]` plus a guard that refuses when another serverless session is running (`restart main` already handles the marker).
