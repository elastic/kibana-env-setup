# Kibana data hub

Ready-made test data for your local Kibana. Pick what you are working on, run a **starter set**, and open the result in Kibana. No need to know the data generators or their flags.

You can use it three ways. They all run the same code, so they always agree:

- **A web page** at `http://localhost:7801/`. Easiest if you just want to click.
- **Kibana's Agent Builder.** Chat with an agent inside your own Kibana. One button sets it up.
- **Claude Code or Cursor**, through MCP.

## Before you start

1. Finish the main [README](../README.md) setup. The hub finds your Kibana checkouts through `~/.kibana-dev.conf`, which `./dev-start.sh setup` writes.
2. Start Kibana in the worktree you want to use (`./dev-start.sh` in the kibana-env-setup folder) and wait until it is up.
3. nvm. The hub needs Node **22.18 or newer**; if your shell has an older one, `npm start` switches to Node 24 with nvm by itself (installing it first if needed). Nothing to do.

## Run it

```sh
cd hub
npm install
npm start
```

Then open `http://localhost:7801/` and pick your worktree in the top right. The page has four tabs, one question each:

| Tab | Answers |
|---|---|
| **Get data** | What can I load? Describe what you are working on, or pick a starter set and press Run. |
| **Break and fix** | What can I break? The failure scenarios, and one row per Synthetics private location. |
| **Status** | Is it working? One line each for SLOs, alerts and Synthetics, with links into Kibana. Clean up and reset live here too. |
| **Chat in Kibana** | How do I ask? Sets up Kibana's agent and lists prompts to copy. |

First visit? Press **Get started** on the Get data tab: it runs `slo-healthy` and `slo-burning` and sets up the Kibana chat in one go. Each row's ⓘ has the details, and **Jobs** in the header shows progress and logs. The **Kibana up / down** menu at the top right shows Kibana, Elasticsearch and (serverless) Docker, and has **Start / Restart** and **Stop** for the selected worktree; the output is under Jobs. It needs a tmux session for that worktree (`./dev-start.sh list`), and it is on the page only, not an MCP tool, so an agent cannot stop your Kibana. Press Ctrl-C to stop the hub. That also stops any running ingestion.

Use another port with `HUB_PORT=7900 npm start`. **Restart the hub after every code change or `git pull`:** it loads its code at start.

## Starter sets

| Set | You get | Needs |
|---|---|---|
| `slo-healthy` | Fake application logs and metrics that behave, plus an availability SLO that stays Healthy. | Kibana |
| `slo-burning` | The same application failing, plus an SLO that is Violated and a burn-rate rule with an active alert. | Kibana |
| `apm-simple` | Three services with traces, about half of the transactions failing. | Kibana |
| `apm-tbs-basic` | A saved, enabled tail-based sampling config with three policies (the control API is still a mock). Needs the tail-sampling routes and the `apm.managedTailSamplingEnabled` flag. | Kibana |
| `synthetics-minimal` | Four mock monitors (some Up, some Down) and a private location. | Kibana, Docker, stateful (local) Elasticsearch |

Notes:

- `slo-healthy` and `slo-burning` write to the same indices. Each SLO only counts its own events, so both work side by side. Resetting the data of one deletes the data of both. The hub tells you before it does.
- The SLOs and rules a set creates are tagged `data-hub`. Re-running a set reuses them. Cleanup only removes objects with that tag; anything you made by hand stays.
- **Re-running `synthetics-minimal` is safe.** It reuses the private location that has your monitors: if its agent is online it changes nothing, otherwise it enrolls a fresh agent into that location. (Older versions of `run-data.sh` created a new location on every run and left the monitors behind on the old one, with no agent. The hub's Synthetics panel spots that and says what to do.)
- **The first `synthetics-minimal` run takes several minutes.** It pulls Elastic Agent Docker images, and nothing shows up in Docker Desktop until the pulls finish. Old Agent images pile up (several GB each); `docker image prune -a` frees the space.
- Sets that keep ingesting run until you stop their job. Data already ingested stays in Elasticsearch.

## Failure scenarios (Synthetics)

Break something on purpose to see how Kibana shows it, then fix it. Each one only touches this worktree's containers.

- **agent-offline** stops the Synthetics Elastic Agent (`elastic-agent-<kibana port>`). Fleet marks the agent Offline after about 5 minutes, and the monitors turn Stale after about 15. (If the agent has been off for longer than the page's time range, Synthetics shows them as Pending instead: no run in the range at all.)
- **fleet-degraded** stops Fleet Server (`fleet-server-<kibana port>`). Fleet shows the agents Offline because they check in through Fleet Server, but the agent container keeps running its last configuration and sending results; new or changed monitors do not reach it.

How to use them:

- On the page: open **Break and fix**, press Break or Fix on the scenario's row, and watch the private location row below. After Break, the row says when Kibana should show it (about 5 minutes).
- In Claude: ask, for example, "break the Synthetics agent", "how are my monitors?" or "fix it" (`break_scenario`, `synthetics_status`, `fix_scenario`).
- In Kibana's Agent Builder: the same questions work once you press the setup button again (it imports the new tools). Turn on "Require user confirmation" for `break_scenario` if you want Kibana to ask first.

## Failure scenario (APM tail-based sampling)

Needs a Kibana with the tail-sampling routes (elastic/kibana PR 309301), `apm.managedTailSamplingEnabled: true` under `feature_flags.overrides` in `config/kibana.dev.yml`, and Kibana in dev mode (`yarn start`, which `kdev` uses). Run **apm-tbs-basic** first.

- **control-api-failed** makes the local control API fail and saves the config again: the config is stored, but `policyState` is `failed`. Fix makes it work again (`synced`).
- The **Status** tab has a "Tail-based sampling" line (on, how many policies, synced / waiting / failed). It only shows on a Kibana where tail-based sampling is available. `synced` means the control API accepted the config, not that collectors run it.
- In Claude or Agent Builder: ask "is my tail-based sampling config applied?" (`tbs_status`).

## Chat with the hub inside Kibana (Agent Builder)

With Kibana running, open the **Chat in Kibana** tab and press **Set up** (or use Get started). It creates:

- a connector named `kibana-data-hub-<worktree>` that points at the hub,
- the hub's tools, imported with the prefix `data_hub.`,
- an agent called **Kibana Data Hub** that has those tools.

Then press **Open chat**, or pick the agent in Agent Builder. Not sure what to ask? The tab lists prompts you can copy, and the agent offers them when you say "hi".

Good to know:

- **Safe to press again** ("Set up again"). It repairs what is missing (for example tools you deleted in Kibana, which silently detaches them from the agent) and never duplicates.
- **One connector per worktree.** The worktree is in the connector's URL, so the agent never has to guess which Kibana it is in. If two worktrees share one Elasticsearch, they also share saved objects, so setting up the second one overwrites the first one's agent.
- **The hub must be running** when you chat. After a hub restart, refresh the Kibana page. If the agent still says "no valid session", press the setup button again.
- **Confirmation prompts.** In the agent's tool settings, turn on "Require user confirmation" for `cleanup_resources`. Leave it off for `reset_data`: the hub's own preview already explains what would be deleted (including other sets' data) and asks first, so Kibana's extra prompt would only ask a second time without more detail.
- The setup uses an internal Kibana route to import tools (`/internal/agent_builder/tools/_bulk_create_mcp`). It can change between Kibana versions; if the setup fails, the error says which step and what Kibana answered.

## Claude Code and Cursor

```sh
claude mcp add --transport http kibana-data-hub http://localhost:7801/mcp
```

Restart Claude Code after adding it. In a new session, run the **getting-started** prompt (type `/` and pick it). It checks which Kibanas are running, shows the sets, asks what you are working on and guides you from there. After changing the hub's server instructions, restart Claude Code, not just `/mcp` reconnect.

Plain `/mcp` works when exactly one Kibana is running. With several, the tools ask which worktree, or use `http://localhost:7801/mcp/<worktree>` to tie the connection to one.

## Starting fresh

In this order, from the page (Jobs, then the Status tab), the agent, or Claude:

1. Stop the running jobs.
2. **Clean up** the hub's SLOs and rules.
3. **Reset** the set's data. This lists the indices and which sets lose data, and asks before deleting.
4. Run the set again.

Reset deletes data only; SLOs and rules stay until cleanup.

## Safety

The hub can start commands and delete data, so it only listens on `127.0.0.1`, rejects any `Host` other than localhost, rejects requests from other websites, and the web API requires a custom header for writes. Callers pick a set by id; they can never send their own command. It has no login, so do not expose the port.

## Tests

```sh
cd hub
npm test
```

## How it is built

- `core/`: no web code. The catalog of sets (as data), the advisor (keyword match, no LLM), SLO and rule handling, the Agent Builder setup, and the "next steps" text every result carries.
- `server/`: one service layer with everything the hub can do. The MCP tools and the web API are thin wrappers around it.
- `ui/`: React and EUI, bundled by esbuild when you run `npm start`. Every list is built from one row component (`ui/components/Row.tsx`): name, a few words, actions, details behind ⓘ. Keep it that way: the page answers "is it working, and what do I do", and leaves the detail to Kibana.
- Every name the hub writes into Kibana (MCP server, tool prefix, agent id and name) is in `core/names.ts`.

To add a starter set, add an entry to `core/catalog.ts` with the `run-data.sh` arguments, a `tagline` of five words or fewer (a test checks it), what the data contains in plain words, what to try next, and (optionally) the SLO it should create.
