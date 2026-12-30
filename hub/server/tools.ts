import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { GETTING_STARTED } from '../core/guide.ts';
import { HUB_NAME } from '../core/names.ts';
import { SCENARIOS } from '../core/scenarios.ts';
import type { HubService } from './service.ts';

export type { HubDeps } from './service.ts';

/** Sent to the client at connect time; Claude Code adds it to the model's instructions. */
export const SERVER_INSTRUCTIONS = `${HUB_NAME} gives Kibana developers ready-made test data ("starter sets") in their local Kibana worktrees.
Every tool result has a "nextSteps" list. After each call, pass those suggestions on to the developer briefly, in plain words, so they always know what they can do next. Many users are new to Kibana Observability and do not know what to ask.
Re-running a set is safe: the SLOs and rules it created earlier are reused, never duplicated. Do not create SLOs or rules for a set yourself; the hub does it.
To check how the hub's SLOs and rules are doing, call resources_status; never guess their state. For Synthetics monitors and private locations, call synthetics_status. For APM tail-based sampling, call tbs_status.
Failure scenarios (list_scenarios, break_scenario, fix_scenario) break things on purpose for testing; only break something when the developer asks.
For a clean start of a set: stop its jobs, call cleanup_resources, call reset_data, then run_set again. Explain this order when the developer asks for a fresh start.
The hub also has a web page at http://localhost:7801/ that shows the same sets, jobs and SLO status. Mention it if the developer prefers clicking.`;

const json = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
});

const failure = (error: unknown) => ({
  isError: true,
  content: [{ type: 'text' as const, text: (error as Error).message }],
});

const safely = async (fn: () => unknown) => {
  try {
    return json(await fn());
  } catch (error) {
    return failure(error);
  }
};

const worktreeArg = z
  .string()
  .optional()
  .describe(
    'Usually leave this out. The hub then uses the worktree of the Kibana you are connected from (Agent Builder), or else the only worktree whose Kibana is running; if that is unclear, the call fails and says so. Otherwise give a name (for example "onweek-data-hub") or absolute path from list_worktrees. Never guess a name from a URL or a page title. Every result says which worktree it used.'
  );

const SET_ID_HINT =
  'Starter set id from list_sets or recommend, for example "slo-burning". Not an SLO, rule or job id; resources_status gives each object\'s setId.';
const setIdArg = z.string().describe(SET_ID_HINT);

export interface HubServerOptions {
  /**
   * The worktree this session belongs to, from the URL the client connected to (/mcp/<worktree>).
   * Kibana's .mcp connector stores that URL, so each Kibana tells the hub which worktree it is.
   * When set it is authoritative: an agent that guesses another, valid name must not silently
   * act on a different Kibana.
   */
  sessionWorktree?: string;
}

/** One McpServer per session: the SDK binds a server to a single transport. */
export function createHubServer(service: HubService, options: HubServerOptions = {}): McpServer {
  const { sessionWorktree } = options;
  const wt = (worktree?: string) => {
    const given = worktree?.trim();
    if (!sessionWorktree) return given || undefined;
    if (given) {
      let name: string | undefined;
      try {
        name = service.worktreeName(given);
      } catch {
        name = undefined;
      }
      if (name !== sessionWorktree) {
        throw new Error(
          `This connection belongs to worktree "${sessionWorktree}", so it cannot act on "${given}". Leave worktree out. To work on another worktree, use that worktree's own Kibana or the hub web page.`
        );
      }
    }
    return sessionWorktree;
  };
  const server = new McpServer(
    { name: HUB_NAME, version: '0.1.0' },
    { instructions: SERVER_INSTRUCTIONS }
  );

  server.registerPrompt(
    'getting-started',
    {
      title: 'Getting started',
      description: 'New here? Find out which Kibana is running, what test data exists, and get it ingested step by step.',
    },
    () => ({ messages: [{ role: 'user', content: { type: 'text', text: GETTING_STARTED } }] })
  );

  server.registerTool(
    'list_sets',
    {
      title: 'List starter sets',
      description:
        'Lists the starter data sets for Kibana Observability development: what each one ingests ("contents" describes the generated data in plain words), what it needs (Kibana, Docker, stateful ES), what it creates in Kibana and what to try once it is ready ("tryNext"). When the developer asks what a set contains, answer from "contents".',
      inputSchema: {},
    },
    async () => safely(() => service.listSets())
  );

  server.registerTool(
    'recommend',
    {
      title: 'Recommend a starter set',
      description:
        'Ranks starter sets for a described use case, for example "testing SLO burn rate alerts". Returns matches with scores. An empty list means no set fits: say so instead of guessing.',
      inputSchema: {
        useCase: z.string().min(3).describe('What the developer is building or testing, in their own words'),
      },
    },
    async ({ useCase }) => safely(() => service.recommend(useCase))
  );

  server.registerTool(
    'list_worktrees',
    {
      title: 'List Kibana worktrees',
      description:
        'Lists the Kibana checkouts this dev environment knows about, with Kibana port, ES host, whether ES is remote or serverless, and whether Kibana is up right now. Credentials are never returned.',
      inputSchema: {},
    },
    async () => safely(() => service.listWorktrees())
  );

  server.registerTool(
    'check_prerequisites',
    {
      title: 'Check prerequisites',
      description:
        'Checks whether a worktree is ready for a starter set (Kibana reachable, Docker running, stateful ES). run_set does this itself; use this to explain what is missing.',
      inputSchema: { setId: setIdArg, worktree: worktreeArg },
    },
    async ({ setId, worktree }) => safely(() => service.checkPrerequisites(setId, wt(worktree)))
  );

  server.registerTool(
    'run_set',
    {
      title: 'Run a starter set',
      description:
        'Starts ingesting a starter set into a worktree and returns a job at once. Prerequisites are checked first; nothing runs if one fails. Sets marked longRunning keep ingesting until stop_job is called. Sets with "resources" also create their Kibana objects (for example an SLO and a burn-rate rule, tagged data-hub) once the first documents arrive; do not create those yourself. Re-running is safe: existing objects are reused. Poll get_job for progress.',
      inputSchema: { setId: setIdArg, worktree: worktreeArg },
    },
    async ({ setId, worktree }) => safely(() => service.runSet(setId, wt(worktree)))
  );

  server.registerTool(
    'get_job',
    {
      title: 'Get job status',
      description:
        'Returns a job\'s status, current step and the last log lines. Job ids look like "job-1" (from run_set or list_jobs). Status "running" with phase "ingesting" means data is flowing. "resources" shows the Kibana objects the set creates (waiting for data, creating, created or failed with the reason). Offer the "explore" links and "nextSteps" to the developer.',
      inputSchema: {
        jobId: z.string(),
        tail: z.number().int().min(1).max(200).optional().describe('Number of log lines (default 20)'),
      },
    },
    async ({ jobId, tail }) => safely(() => service.getJob(jobId, tail))
  );

  server.registerTool(
    'list_jobs',
    {
      title: 'List jobs',
      description: 'Lists jobs started since the hub started, newest last, each with its next steps.',
      inputSchema: {},
    },
    async () => safely(() => service.listJobs())
  );

  server.registerTool(
    'stop_job',
    {
      title: 'Stop a job',
      description:
        'Stops a running job, for example a long-running ingestion. Data already ingested stays in ES. Job ids look like "job-1".',
      inputSchema: { jobId: z.string() },
    },
    async ({ jobId }) => safely(() => service.stopJob(jobId))
  );

  server.registerTool(
    'cleanup_resources',
    {
      title: 'Clean up hub-created Kibana objects',
      description:
        'Deletes the burn-rate rules and SLOs the hub created (tagged data-hub) in a worktree, for one set or for all sets. Ingested data stays in ES. Objects created by hand are never touched.',
      inputSchema: {
        worktree: worktreeArg,
        setId: z
          .string()
          .optional()
          .describe(`${SET_ID_HINT} Only this set's objects. Omit to remove everything the hub created.`),
      },
    },
    async ({ worktree, setId }) => safely(() => service.cleanupResources(wt(worktree), setId))
  );

  server.registerTool(
    'resources_status',
    {
      title: 'Status of hub-created SLOs and rules',
      description:
        'Reads from Kibana the current status of every SLO the hub created in a worktree (Healthy, Degrading, Violated or No data, with SLI value and remaining error budget) and of every burn-rate rule (active alerts on its last run). Use this whenever the developer asks how an SLO or alert is doing. sliValue and errorBudgetRemaining are ratios: 0.95 means 95%, -19 means -1900%. Each entry has the setId to pass to cleanup_resources. dataAgeMinutes is how old the set\'s newest event is: 5 or more means no data is arriving (its job is not running), so a burn-rate alert recovers within a few hours while the SLO keeps its status.',
      inputSchema: { worktree: worktreeArg },
    },
    async ({ worktree }) => safely(() => service.resourcesStatus(wt(worktree)))
  );

  server.registerTool(
    'reset_data',
    {
      title: 'Reset a set\'s data',
      description:
        'Deletes the data a starter set ingested in a worktree, so the next run starts fresh. Works in two calls. First call it without confirm: nothing is deleted, and the result lists the indices and every set that loses data (some sets share indices, like slo-healthy and slo-burning). Tell the developer that in plain words and ask. Only after they agree, call it again with confirm: true. Refuses while a job is still writing. Run cleanup_resources first so old SLO results go too.',
      inputSchema: {
        setId: setIdArg,
        worktree: worktreeArg,
        confirm: z
          .boolean()
          .optional()
          .describe('Leave out on the first call to get a preview. Pass true only after the developer agreed to the preview.'),
      },
    },
    async ({ setId, worktree, confirm }) => safely(() => service.resetData(setId, wt(worktree), confirm === true))
  );

  server.registerTool(
    'setup_agent_builder',
    {
      title: 'Set up Agent Builder',
      description:
        'Sets up Kibana\'s Agent Builder for a worktree in one go: a connector to this hub, the hub\'s tools, and an agent that has them. Safe to repeat: it repairs what is missing and never duplicates. Use it when the developer wants to chat with the hub inside Kibana.',
      inputSchema: { worktree: worktreeArg },
    },
    async ({ worktree }) => safely(() => service.setupAgentBuilder(wt(worktree)))
  );

  server.registerTool(
    'synthetics_status',
    {
      title: 'Synthetics status',
      description:
        'Reads the Synthetics monitors in a worktree and, per private location, how many monitors it runs (up, down, pending, stale, disabled) and whether its Elastic Agent is online. Counts match Kibana\'s Synthetics page. Use it whenever the developer asks how their monitors or private locations are doing, or after break_scenario / fix_scenario to see the effect. Never guess monitor or agent state.',
      inputSchema: { worktree: worktreeArg },
    },
    async ({ worktree }) => safely(() => service.syntheticsStatus(wt(worktree)))
  );

  server.registerTool(
    'tbs_status',
    {
      title: 'Tail-based sampling status',
      description:
        'Reads the APM tail-based sampling config saved in a worktree: whether one is saved, whether sampling is on, how many policies it has, and policyState (synced: the control API accepted it; pending: waiting for it; failed: the call failed). Use it when the developer asks about tail-based sampling or TBS, or after break_scenario / fix_scenario with control-api-failed. "available": false means this Kibana has no tail-sampling routes or the feature flag is off. Never guess the state.',
      inputSchema: { worktree: worktreeArg },
    },
    async ({ worktree }) => safely(() => service.tbsStatus(wt(worktree)))
  );

  const scenarioIdArg = z
    .string()
    .describe(
      `Exact scenario id, one of: ${SCENARIOS.map((sc) => `"${sc.id}" (${sc.title})`).join(', ')}. Never make one up from a title.`
    );

  server.registerTool(
    'list_scenarios',
    {
      title: 'List failure scenarios',
      description:
        'Lists the Synthetics failure scenarios the hub can cause on purpose, to test how Kibana shows a problem: what breaks, what the developer will see and where, how long it takes to show, and what fix does.',
      inputSchema: {},
    },
    async () => safely(() => service.listScenarios())
  );

  server.registerTool(
    'break_scenario',
    {
      title: 'Break on purpose (failure scenario)',
      description:
        'Causes a failure scenario in a worktree, for example "agent-offline" stops this worktree\'s Synthetics Elastic Agent. Only call it when the developer asked for it. Returns a job; tell the developer what they will see, where and after how long ("visibleAfter"), and that fix_scenario undoes it. Refuses while the same scenario is already running.',
      inputSchema: { scenarioId: scenarioIdArg, worktree: worktreeArg },
    },
    async ({ scenarioId, worktree }) => safely(() => service.breakScenario(scenarioId, wt(worktree)))
  );

  server.registerTool(
    'fix_scenario',
    {
      title: 'Fix a failure scenario',
      description:
        'Undoes a failure scenario in a worktree, for example "agent-offline" starts this worktree\'s stopped agent again. Returns a job. Afterwards call synthetics_status to confirm it recovered; monitors leave "stale" only after their next run.',
      inputSchema: { scenarioId: scenarioIdArg, worktree: worktreeArg },
    },
    async ({ scenarioId, worktree }) => safely(() => service.fixScenario(scenarioId, wt(worktree)))
  );

  server.registerTool(
    'verify_set',
    {
      title: 'Verify a starter set',
      description:
        'Counts the set\'s documents in Elasticsearch to confirm the data arrived. When it succeeds, show the developer the "explore" links (Discover first) before suggesting anything else, such as stopping the job.',
      inputSchema: { setId: setIdArg, worktree: worktreeArg },
    },
    async ({ setId, worktree }) => safely(() => service.verifySet(setId, wt(worktree)))
  );

  return server;
}
