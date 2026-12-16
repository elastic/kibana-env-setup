# Remote ES and serverless

[← Back to the README](../README.md)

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

**Manual alternative:** Copy `config/kibana-remote-es.yml.example` to `~/.kibana-remote-es.yml` and paste your oblt-cli output there. The `server:` block is automatically stripped and replaced with the correct port. Everything else is kept: ES connection, monitoring indices, APM sources, encryption keys, uptime config, uiSettings, etc.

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
- **Startup:** checks Docker is running, removes leftover serverless containers *before* the readiness poll starts (so Kibana can't attach to a stale cluster), runs `es serverless --kill ...` as a safety net (the CLI refuses to start while old containers exist), waits for `_cluster/health`, then starts `yarn serverless-<type>` in the right pane. The ES log is truncated on each start (the nodes are chatty).
- **Mock IdP / UIAM:** serverless Kibana needs the mock IdP. `--mockIdpPlugin.enabled=false` in `KBN_EXTRA_ARGS` makes it die with "`xpack.security.uiam.enabled` must be `true`", so `kbn-start.sh` drops that flag in serverless mode (with a warning).
- **UIAM token expiration:** `kbn-start.sh` passes `--uiam-ephemeral-token-expiration=PT5M` (UIAM's own default) to `es serverless`. Without it the CLI fails with "expiration []": the option is declared as a string, `getopts` fills `""` when unset, and the range check rejects it (still present on Kibana `main`). Override with `SERVERLESS_UIAM_TOKEN_EXPIRATION=<ISO-8601 duration>` in `~/.kibana-dev.conf`; set it empty to omit the flag once Kibana fixes it.
- **One serverless session at a time:** this is by design in Kibana's `kbn-es` (`utils/docker.ts`): the containers have fixed names (`es01`, `es02`, `uiam`, `uiam-cosmosdb`) on a fixed `elastic` network, `es02` always publishes ports 9202/9302 and `es01` 9300 besides `--port`, and `--kill` removes the containers by name. So:
  - **Ownership** is read from `es01`'s `http.port` (set from `--port`). `new`/`switch --serverless` and `kbn-start.sh` refuse to start while another session owns the cluster. `SERVERLESS_TAKEOVER=true` overrides: it stops the other session's cluster and its Kibana, and leaves that tmux session open for you to `kill`.
  - **Cleanup:** `kill`, `restart`, `stop` and `switch` remove the containers (never kill the port — that would hit Docker) only when their own session owns the cluster.
  - **Concurrent starts** wait on a lock (`$TMPDIR/kbn-serverless-start.lock`, held until the new `es01` exists; up to `SERVERLESS_LOCK_WAIT` seconds, default 300). The running launch also keeps an owner token (`$TMPDIR/kbn-serverless-owner`: pid + ES port) for its whole lifetime, so a second launch — the same session included — is refused ("another kbn-start (pid N) is already running"). `restart` stops the old launch first; a lock or token whose process died is taken over.
  - **Ports:** see [Port assignments](commands.md#port-assignments) — 9202/9300/9302 are kept free so a stateful session never blocks serverless.
- **Not passed in serverless mode:** the per-port cookie flag. Serverless Kibana would accept it, but every start recreates the UIAM state (`es serverless --kill`), so a fixed cookie name goes stale anyway. `kibana-main` has no `--serverless` flag.
- **Login fails with a 400** (`[0x50EC99/AUTHENTICATION.USER] Bad request`) after a restart: the browser still sends the session cookie from the previous start, which the new UIAM doesn't know. Clear the `localhost` cookies (DevTools → Application → Cookies) or use a private window. The Kibana pane prints this tip on every serverless start.
- **Memory:** serverless ES runs as Docker containers (2 ES nodes `es01`/`es02` plus `uiam` and `uiam-cosmosdb`, ~6 GB total in one measurement), and every Kibana dev instance runs its own optimizer. `dev-start.sh list` prints an approximate memory summary and warns above `MEM_WARN_GB` (default 16) of Kibana/ES host processes plus serverless ES containers (actual usage from `docker stats`, since `ps` can't see inside Docker's VM; the Docker VM limit is shown separately as a cap) or `MEM_WARN_INSTANCES` (default 3) *running* Kibana instances (idle tmux sessions are shown but not counted; the figure is resident memory, so Activity Monitor can show more because macOS compresses/swaps). Fixes: stop idle sessions, `restart <s> --no-watch` for secondary ones, and check `docker stats --no-stream` to see which containers hold the memory (serverless ES heap is fixed at ~1.5 GB per node by `kbn-es`, so Docker Desktop's memory setting won't shrink the nodes — but macOS can show Docker at 3x the containers' real use because its VM keeps grown memory/cache; a cap of ~10–12 GB bounds that, and restarting Docker Desktop releases it). Symptoms of starvation: Fleet "Request timed out" retries and "Event loop utilization" warnings.

Both YAML formats are detected by `kbn-start.sh`:

- **Template format**: `elasticsearch.hosts:` → `- "http://..."`
- **oblt-cli format**: `elasticsearch:` → `hosts: https://...`
