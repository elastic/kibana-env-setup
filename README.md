# Kibana Dev Environment

Run Kibana locally with one command, keep several branches running side by side, and load realistic test data. It uses tmux (one terminal session per branch) and git worktrees (one folder per branch), and starts Elasticsearch and Kibana for you.

[📊 Visual workflow guide](https://elastic.github.io/kibana-env-setup/kibana-dev-workflow.html)

New here? Follow **Your first day** below. The [more docs](#more-docs) at the end are for when you need them.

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
- [ ] **nvm**. The scripts install and switch to each branch's Node version (from its `.nvmrc`) on start.
- [ ] **tmux**: `brew install tmux`. The shortcuts in this README assume the `~/.tmux.conf` below (prefix **Ctrl-a**); with tmux's default config the prefix is Ctrl-b.
- Optional: **oblt-cli** for [Remote ES](docs/remote-es.md).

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

The wizard asks for your Kibana repo path, worktrees folder and ports (press Enter to accept the defaults) and writes `~/.kibana-dev.conf`. On a fresh clone it also creates your local `config/kibana.dev.yml.template` from the example. Run `setup` again any time to change the answers; `config/kibana-dev.conf.example` lists every setting.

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

Open the [test data hub](docs/test-data.md#test-data-hub): pick what you are working on and it loads it for you, from a web page or from a chat inside Kibana.

```bash
cd <env-setup-dir>/hub && npm install && npm start   # then open http://localhost:7801/
```

### Stop and start again

- `Ctrl-a d` detaches: you leave tmux, everything keeps running.
- `./dev-start.sh` the next morning creates `kibana-feat` if it is missing, starts ES and Kibana if the session exists but they are stopped, and attaches. To only look at a session without starting anything, use `./dev-start.sh attach feat`. `kibana-main` is optional (a second Kibana and Elasticsearch): add `--with-main`, or `START_MAIN=true` in `~/.kibana-dev.conf`.
- `./dev-start.sh stop` stops ES and Kibana in every session to free memory, plus the Synthetics Fleet Server and Agent containers if they run; the sessions, worktrees, data and those containers stay. `./dev-start.sh stop feat` stops just one. Start again with `./dev-start.sh restart feat` (or plain `./dev-start.sh`).
- `./dev-start.sh kill-all` closes every Kibana session.
- Something not working? `./dev-start.sh doctor` checks your tools, config, Kibana checkout, ports and disk, and prints the fix for each problem.

## Daily workflow

**Morning:**

```bash
./dev-start.sh
```

**Switch between sessions:**

```
Ctrl-a s  →  select another session (kibana-feat, kibana-main if started)
```

**Review a colleague's PR:**

```bash
./dev-start.sh new --pr 312797            # PR number or URL: fetches the PR head (snapshot, review only)
./dev-start.sh new --pr 312797 --fork     # also adds the author's fork as a git remote and tracks their branch, so `git push` goes to it
./dev-start.sh new colleague-branch       # by name: offers the matching open PR, or creates the branch from upstream/main
# when done:
./dev-start.sh kill colleague-branch
```

Needs the GitHub CLI (`gh auth login`). `switch` takes the same `--pr` / `--fork` flags. A local branch with the same name that has diverged from the PR is never overwritten. Pushing to the author's branch needs write access to their fork (the PR's "Allow edits from maintainers").

**Start a new feature:**

```bash
./dev-start.sh switch feature/new-feature
```

**End of day:**

```
Ctrl-a d   # detach — sessions keep running
```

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

## More docs

- [Commands & configuration](docs/commands.md): every `dev-start.sh` command, ports, tmux layout, `kibana.dev.yml` template, starting fresh.
- [Remote ES and serverless](docs/remote-es.md): oblt-cli clusters, Elastic Cloud, `--serverless`.
- [Test data and checks](docs/test-data.md): the data hub, `run-data.sh`, heartbeat monitors, `run-checks.sh`.
- [Working on this repo](docs/development.md): tests, known behaviours, design decisions.
- [Data hub](hub/README.md): the web page, Agent Builder chat and MCP server.
