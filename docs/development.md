# Working on this repo

[← Back to the README](../README.md)

## Code layout

`dev-start.sh` is a short entry point. It finds its own folder, loads `lib/` (settings first, then colors and shared helpers) and every file in `commands/`, then routes the command.

| Folder | What goes there |
|---|---|
| `lib/` | Shared code: `config.sh` (settings and defaults), `colors.sh`, `state.sh`, `ports.sh`, `kibana-config.sh` (generates `kibana.dev.yml`), `docker.sh`, `versions.sh`, `tmux.sh` (session layout) |
| `commands/` | One file per command, named after it (`switch.sh` defines `cmd_switch`), plus helpers only that command uses |
| `scripts/` | Standalone helpers: `kbn-start.sh`, `run-data.sh`, `run-checks.sh`, `generate-monitors.js`, `sync-skill.sh` |
| `config/` | `kibana.dev.yml.template` and the `.example` files |

To add a command: create `commands/<name>.sh` with a `cmd_<name>` function and add one line to the router at the bottom of `dev-start.sh` (and to `commands/help.sh`). Tests load real functions with `load_fn <name>` from `tests/test-helpers.sh`, wherever the function lives.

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
