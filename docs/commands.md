# Commands & configuration

[← Back to the README](../README.md)

## Commands

```bash
./dev-start.sh                            # start/attach kibana-feat; starts ES + Kibana if stopped (+ recover orphaned worktrees)
./dev-start.sh --with-main                # also start kibana-main (or START_MAIN=true in ~/.kibana-dev.conf)
./dev-start.sh switch <branch>            # replace kibana-feat with a new branch (local ES)
./dev-start.sh switch <branch> --remote   # switch with remote ES (reads ~/.kibana-remote-es.yml)
./dev-start.sh new <branch>               # spin up a temporary session (PR review, hotfix)
./dev-start.sh new <branch> --full        # temporary session with full layout (checks + ftr)
./dev-start.sh new <branch> --remote      # temporary session with remote ES
./dev-start.sh new <branch> --full --remote  # full session + remote ES
./dev-start.sh switch <branch> --serverless  # serverless oblt (Docker ES + serverless Kibana); =security / =es for other project types
./dev-start.sh new <branch> --serverless     # temporary serverless session
./dev-start.sh switch|new <branch> --name=<dir>  # custom worktree folder name (one plain name: letters, digits, . _ -; an existing folder is reused only if it's a worktree on that branch)
./dev-start.sh sync                       # regenerate kibana.dev.yml from template (all sessions)
./dev-start.sh sync feat                  # regenerate for a specific session
./dev-start.sh sync main --remote         # switch kibana-main to remote ES
./dev-start.sh sync main --local          # switch kibana-main back to local ES
./dev-start.sh sync <branch>              # worktree with no kibana.dev.yml: generates one with fresh ports (then: restart <session>)
./dev-start.sh status                     # health check — ping ES + Kibana for all sessions
./dev-start.sh stop                       # stop ES + Kibana (and Synthetics Fleet Server/Agent containers) in every session; sessions, worktrees, data, containers stay
./dev-start.sh stop feat                  # stop one: main | feat | <branch>
./dev-start.sh restart main               # restart ES + Kibana in kibana-main, then attach (an Error from kbn-start is shown instead; --no-attach skips attaching)
./dev-start.sh restart feat               # restart ES + Kibana in kibana-feat
./dev-start.sh restart slo-crash          # restart a hotfix session
./dev-start.sh restart feat --no-watch    # one-off restart without file watcher (QA / FSEvents workaround)
./dev-start.sh clean                      # list ES data folders + sizes
./dev-start.sh clean main                 # delete ES data for kibana-main
./dev-start.sh clean feat                 # delete ES data for current feat branch
./dev-start.sh clean --orphans              # list ES data no worktree or session uses, then ask to delete it
./dev-start.sh doctor                     # check tools, config, Kibana checkout, ports and disk; prints the fix for each problem
./dev-start.sh clean all                  # delete ALL ES data
./dev-start.sh renew                      # refresh remote ES creds (auto-creates cluster if gone)
./dev-start.sh renew --cluster-name <n>   # refresh with explicit cluster name
./dev-start.sh renew --session feat       # only update feat session (others keep current cluster)
./dev-start.sh setup                      # interactive config wizard (paths, ports, optional shortcuts)
./dev-start.sh kill <branch>              # kill session + remove worktree; asks to delete its ES data (--keep-data / --delete-data skip the question)
./dev-start.sh kill-all                   # kill all kibana-* sessions
./dev-start.sh prune                      # remove orphaned worktrees (no active session)
./dev-start.sh list                       # show sessions, worktrees, port assignments, memory summary + warnings
./dev-start.sh attach <branch>            # attach to an existing session without starting anything
./dev-start.sh help                       # usage
```

### `switch` vs `new`

| Command | Use when |
|---|---|
| `switch <branch>` | Starting a new feature. Replaces `kibana-feat` — the new branch gets the default ports (5601/9200) automatically. |
| `new <branch>` | Need to run another branch alongside your current work — PR review, hotfix, testing a colleague's branch. |

Both commands auto-create the branch from `upstream/main` if it doesn't exist locally or on origin — no manual branch setup needed. For `switch`, the branch check happens before any session or worktree is torn down, so if it fails your current `kibana-feat` is left untouched.

## Port assignments

| Session | Kibana | ES | Host |
|---|---|---|---|
| `kibana-feat` | 5601 | 9200 | localhost |
| `kibana-main` | 5602 | 9201 | localhost |
| `kibana-<branch>` | 5604+ (auto) | 9203+ (auto; 9202 skipped) | localhost |

9202, 9300 and 9302 are never handed out: serverless ES (`kbn-es`) always publishes them, whatever its `--port`, so a session holding one would stop any serverless cluster from starting. For the same reason a stateful ES whose transport port (ES port + 100) would land on one of them uses ES port + 1000 instead (`kibana-feat`: 9300 → 10200).

`./dev-start.sh list` shows current port assignments and warns if any `kibana.dev.yml` has mismatched ports.

## Session layout

Each session has the same window structure:

| # | Window | Panes |
|---|---|---|
| 0 | servers | left: ES + bootstrap · right: Kibana (auto-started). Detects remote ES and skips local ES. |
| 1 | scripts | left: `<env-setup-dir>/scripts/run-data.sh synthetics` · middle: `<env-setup-dir>/scripts/run-data.sh slo` · right: `<env-setup-dir>/scripts/run-data.sh apm` (synthtrace `simple_trace --live`) (pre-populated, press Enter to run) |
| 2 | git | single pane |
| 3 | editor | single pane |

Full sessions (`kibana-feat`, `kibana-main`, or `new --full`) also get:

| # | Window | Panes |
|---|---|---|
| 4 | checks | top-left: eslint · top-right: type check · bottom: jest |
| 5 | ftr | left: ftr server · right: ftr runner |

The `checks` window uses `run-checks.sh` — a helper script that scopes lint, type check, and jest to files/plugins changed on your branch (via `git merge-base HEAD upstream/main`). Press Enter in any pane to run that check.

## Kibana config template

`config/kibana.dev.yml.template` is your local, untracked template. `./dev-start.sh setup` creates it from `config/kibana.dev.yml.template.example` when it is missing (it never overwrites an existing one), and it is picked up automatically after that. An older install that still has the template in the repo root keeps working until you move it into `config/`. When a session is created, the script generates a `config/kibana.dev.yml` in each worktree by replacing the `__KIBANA_PORT__` and `__ES_PORT__` placeholders with the correct values.

To customise defaults (credentials, Fleet config, remote ES, etc.), edit `config/kibana.dev.yml.template` in the repo directly.

To propagate template changes to all running sessions without tearing them down:

```bash
vim config/kibana.dev.yml.template   # add a logger, feature flag, etc.
./dev-start.sh sync                  # regenerate kibana.dev.yml in all worktrees
./dev-start.sh restart feat          # restart to pick up changes
```

> **Note on config regeneration:**
>
> - `switch` — always regenerates `kibana.dev.yml`. Without `--remote`, generates local ES config from template. With `--remote`, generates from `~/.kibana-remote-es.yml`. This means you can freely switch between local and remote by re-running `switch` with or without the flag.
> - `new` — if `kibana.dev.yml` already exists (e.g. from a previous run), it is left untouched and a warning is shown (unless `--remote` is passed, which always regenerates). Delete it and re-run if you want to regenerate from the template with fresh ports.
> - `dev-start.sh` (no args), `kibana-main` — only generates if the file doesn't exist. An existing config is always left untouched.
> - `dev-start.sh` (no args), `kibana-feat` — keeps the existing config if ports are correct. Regenerates automatically if ports are wrong.

## Starting fresh (clean ES data)

ES data is stored outside the Kibana repo, in the folder set as `ES_DATA_BASE` in `~/.kibana-dev.conf` — one subfolder per session (e.g. `main-cluster`, `slo-filters`). This avoids polluting git status.

To wipe a cluster and start fresh:

```bash
./dev-start.sh clean              # see what's there + sizes
./dev-start.sh clean main         # wipe kibana-main data
./dev-start.sh clean feat         # wipe current feat branch data
./dev-start.sh clean --orphans      # only data no worktree or session uses (asks first)
./dev-start.sh clean all          # wipe everything
```

Next time ES starts, it creates a fresh empty cluster automatically.
