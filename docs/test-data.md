# Test data and checks

[← Back to the README](../README.md)

## Test data hub

The [data hub](../hub/README.md) wraps `run-data` in ready-made **starter sets** (SLOs, APM, Synthetics) and failure scenarios. Pick what you are working on, run it, and open the result in Kibana. It works from a web page, from a chat inside Kibana (Agent Builder), and from Claude Code or Cursor.

```bash
cd hub && npm install && npm start    # needs Node 22.18 or newer; then open http://localhost:7801/
```

It needs `./dev-start.sh setup` done (it reads `~/.kibana-dev.conf`) and Kibana running in the worktree you pick. Details are in [hub/README.md](../hub/README.md).

## Data ingestion (run-data.sh)

`run-data.sh` loads test data into the Kibana of **the worktree you are in**: it reads ports and credentials from that worktree's `config/kibana.dev.yml`. Run it from anywhere else and it stops with "Must be run from a Kibana repo directory".

You rarely type it: each session's `scripts` window has the commands ready (press Enter once Kibana is up; the script waits for it), and the [data hub](#test-data-hub) runs it for you. By hand, from the worktree:

```bash
cd <worktrees-dir>/<branch>
<env-setup-dir>/scripts/run-data.sh slo                             # SLO data (fake_stack, via data_forge.js)
<env-setup-dir>/scripts/run-data.sh apm                             # live APM traces (synthtrace simple_trace)
<env-setup-dir>/scripts/run-data.sh synthetics                      # private location: Fleet Server + Elastic Agent in Docker
<env-setup-dir>/scripts/run-data.sh synthetics monitors --minimal   # 4 monitors + mock results
<env-setup-dir>/scripts/run-data.sh synthetics break <scenario>     # agent-offline | fleet-degraded; `fix <scenario>` undoes it
<env-setup-dir>/scripts/run-data.sh synthetics reset                # ⚠ wipes ALL Fleet state: monitors, locations, agents, policies
```

It works with local and remote ES. Data is always written as the `elastic` superuser, since service accounts like `kibana_system_user` can't write data indices.

More detail (other Kibana spaces, several Kibanas at once, remote-only monitors, what `synthetics` checks, Fleet reset): [kibana-dev-env/references/run-data.md](../kibana-dev-env/references/run-data.md).

### Heartbeat / k8s autodiscovery monitors

**Heartbeat with multiple Kibanas:** the minikube Agent is named per instance (`elastic-agent-synthetics-<kibana-port>`, with its own manifest, ConfigMap, RBAC and ES API key), so two worktrees with separate ES clusters can both show heartbeat monitors. Service annotations are shared; `heartbeat reset` keeps them while another instance's Agent exists. The first `deploy` removes the old single fixed-name Agent.

`<env-setup-dir>/scripts/run-data.sh synthetics heartbeat` sets up **read-only "heartbeat" monitors** — pings shipped straight to `synthetics-`* by an Elastic Agent running Kubernetes autodiscovery, with **no Kibana saved object** behind them. This is the input the Synthetics app's heartbeat-monitor surfacing consumes, so it's what you need to review/verify that feature.

**One-shot (recommended):** `up` runs the whole pipeline — starts minikube (if needed), deploys the OpenTelemetry demo (if the namespace is missing), deploys the Agent, annotates the Services, waits, and verifies:

```bash
# local ES
<env-setup-dir>/scripts/run-data.sh synthetics heartbeat up

# remote / oblt-cli ES (superuser is `admin`, password in kibana.dev.yml's loginAssistanceMessage)
DATA_USERNAME=admin DATA_PASSWORD='<admin-pw>' <env-setup-dir>/scripts/run-data.sh synthetics heartbeat up
```

> `up` reuses `DATA_USERNAME`/`DATA_PASSWORD` for the otel-demo deploy too (it exports them as `KIBANA_*`/`ELASTICSEARCH_*`), so one credential set drives everything. Override the post-annotate wait with `HB_WAIT=<seconds>` (default 75).

> **Local ES:** the in-cluster Agent can't reach `localhost` (that's the pod itself), so for a local ES host the script rewrites `localhost`/`127.0.0.1` to `host.minikube.internal` in the Agent manifest only. ES must also listen beyond loopback — add `ES_BIND_ALL=true` to `~/.kibana-dev.conf` once (`kbn-start.sh` then starts local ES with `-E network.host=0.0.0.0`; ignored with remote ES) and restart ES. This exposes dev ES (default creds) on your network. Otherwise the Agent logs `dial tcp …:9200: connection refused` and no pings land (check with `<env-setup-dir>/scripts/run-data.sh synthetics heartbeat status`).

Autodiscovery needs *live* k8s Services to watch (which oblt-cli's indexed oteldemo data can't provide), which is why `up` deploys the demo into minikube.

**Individual steps** (if you'd rather drive it manually, or minikube + otel demo are already up):

```bash
<env-setup-dir>/scripts/run-data.sh synthetics heartbeat deploy     # install synthetics pkg, create API key, deploy Agent to minikube
<env-setup-dir>/scripts/run-data.sh synthetics heartbeat annotate   # annotate otel-demo Services → autodiscovered monitors start pinging
<env-setup-dir>/scripts/run-data.sh synthetics heartbeat verify     # confirm synthetics-* pings landed (+ location/space fields; FRESH/STALE verdict)
<env-setup-dir>/scripts/run-data.sh synthetics heartbeat break <s>  # inject a failure: dead-key (default) | agent-down | unannotate
<env-setup-dir>/scripts/run-data.sh synthetics heartbeat fix <s>    # restore from a break scenario (same names)
<env-setup-dir>/scripts/run-data.sh synthetics heartbeat clear      # delete only the ping data (monitors vanish from UI; Agent repopulates)
<env-setup-dir>/scripts/run-data.sh synthetics heartbeat status     # show Agent pod + recent logs
<env-setup-dir>/scripts/run-data.sh synthetics heartbeat reset      # full teardown: delete Agent, annotations, pings, and API key
```

Pings land within ~1 min of `annotate`. See `kibana-dev-env/references/heartbeat-autodiscovery.md` for the full runbook and troubleshooting (minikube stale kubeconfig, `otel_demo.js` 401s, etc.).

## Branch-scoped checks (run-checks.sh)

The checks window runs lint, type check, and jest scoped to files and plugins changed on your branch (compared to `upstream/main` via `git merge-base`). Each check is in its own pane — press Enter to run.

```bash
<env-setup-dir>/scripts/run-checks.sh lint       # eslint on changed .ts/.tsx/.js files
<env-setup-dir>/scripts/run-checks.sh typecheck  # tsc per changed plugin
<env-setup-dir>/scripts/run-checks.sh jest       # jest per changed plugin
```
