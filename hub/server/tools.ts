import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { recommend } from '../core/advisor.ts';
import { getSet, listSets } from '../core/catalog.ts';
import {
  GETTING_STARTED,
  afterCleanup,
  afterListWorktrees,
  afterRecommend,
  afterReset,
  afterResourcesStatus,
  afterRunSet,
  afterVerify,
  forJob,
} from '../core/guide.ts';
import { exploreLinks } from '../core/links.ts';
import { checkPrerequisites, defaultProbes } from '../core/prereqs.ts';
import type { Probes } from '../core/prereqs.ts';
import { cleanupResources, resetData, resourcesStatus } from '../core/resources.ts';
import type { ResourceDeps } from '../core/resources.ts';
import type { Runner } from '../core/runner.ts';
import type { Job, WorktreeConfig } from '../core/types.ts';
import { verifySet } from '../core/verify.ts';
import { findWorktreePaths, loadWorktree, resolveWorktree, toInfo } from '../core/worktree.ts';

export interface HubDeps {
  runner: Runner;
  resolveWorktree?: (nameOrPath: string) => WorktreeConfig;
  listWorktrees?: () => WorktreeConfig[];
  probes?: Probes;
  resourceDeps?: ResourceDeps;
}

/** Sent to the client at connect time; Claude Code adds it to the model's instructions. */
export const SERVER_INSTRUCTIONS = `kibana-data-hub gives Kibana developers ready-made test data ("starter sets") in their local Kibana worktrees.
Every tool result has a "nextSteps" list. After each call, pass those suggestions on to the developer briefly, in plain words, so they always know what they can do next. Many users are new to Kibana Observability and do not know what to ask.
Re-running a set is safe: the SLOs and rules it created earlier are reused, never duplicated. Do not create SLOs or rules for a set yourself; the hub does it.
To check how the hub's SLOs and rules are doing, call resources_status; never guess their state.
For a clean start of a set: stop its jobs, call cleanup_resources, call reset_data, then run_set again. Explain this order when the developer asks for a fresh start.`;

const json = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
});

const failure = (error: unknown) => ({
  isError: true,
  content: [{ type: 'text' as const, text: (error as Error).message }],
});

function jobView(job: Job, tail = 20) {
  const { log, ...rest } = job;
  return { ...rest, logTail: log.slice(-tail) };
}

const worktreeArg = z
  .string()
  .describe('Worktree name (e.g. "onweek-data-hub") or absolute path, as returned by list_worktrees');

/** One McpServer per session: the SDK binds a server to a single transport. */
export function createHubServer(deps: HubDeps): McpServer {
  const resolve = deps.resolveWorktree ?? ((n: string) => resolveWorktree(n));
  const listAll =
    deps.listWorktrees ??
    (() =>
      findWorktreePaths().flatMap((p) => {
        try {
          return [loadWorktree(p)];
        } catch {
          return [];
        }
      }));
  const probes = deps.probes ?? defaultProbes;
  const { runner } = deps;

  /** Links only once data is flowing or the set finished; a failed job has nothing to look at. */
  const linksFor = (job: Job) => {
    const hasData = job.phase === 'ingesting' || job.status === 'succeeded';
    if (!hasData) return undefined;
    const created = (job.resources?.items ?? []).map((item) => ({
      label: `Open the ${item.kind === 'slo' ? 'SLO' : 'burn-rate rule'} "${item.name}"`,
      url: item.url,
    }));
    try {
      return [...created, ...exploreLinks(getSet(job.setId), resolve(job.worktree))];
    } catch {
      return created.length ? created : undefined;
    }
  };

  const fullJob = (job: Job, tail?: number) => ({
    ...jobView(job, tail),
    explore: linksFor(job),
    nextSteps: forJob(job, getSet(job.setId)),
  });

  const server = new McpServer(
    { name: 'kibana-data-hub', version: '0.1.0' },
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
    async () =>
      json({
        sets: listSets(),
        nextSteps: [
          'Describe what you are working on to get a recommendation, or pick a set and run it on a worktree where Kibana is up.',
        ],
      })
  );

  server.registerTool(
    'recommend',
    {
      title: 'Recommend a starter set',
      description:
        'Ranks starter sets for a described use case, e.g. "testing SLO burn rate alerts". Returns matches with scores. An empty list means no set fits: say so instead of guessing.',
      inputSchema: {
        useCase: z.string().min(3).describe('What the developer is building or testing, in their own words'),
      },
    },
    async ({ useCase }) => {
      const recommendations = recommend(useCase, listSets());
      return json({ recommendations, nextSteps: afterRecommend(recommendations) });
    }
  );

  server.registerTool(
    'list_worktrees',
    {
      title: 'List Kibana worktrees',
      description:
        'Lists the Kibana checkouts this dev environment knows about, with Kibana port, ES host, whether ES is remote or serverless, and whether Kibana is up right now. Credentials are never returned.',
      inputSchema: {},
    },
    async () => {
      try {
        const configs = listAll();
        const worktrees = await Promise.all(
          configs.map(async (config) => ({
            ...toInfo(config),
            kibanaUp: (await probes.kibana(config)).ok,
          }))
        );
        const up = worktrees.filter((w) => w.kibanaUp).map((w) => w.name);
        return json({ worktrees, nextSteps: afterListWorktrees(up, worktrees.length) });
      } catch (error) {
        return failure(error);
      }
    }
  );

  server.registerTool(
    'check_prerequisites',
    {
      title: 'Check prerequisites',
      description:
        'Checks whether a worktree is ready for a starter set (Kibana reachable, Docker running, stateful ES). run_set does this itself; use this to explain what is missing.',
      inputSchema: { setId: z.string(), worktree: worktreeArg },
    },
    async ({ setId, worktree }) => {
      try {
        const set = getSet(setId);
        const report = await checkPrerequisites(set, resolve(worktree), probes);
        return json({ ...report, nextSteps: afterRunSet(set, undefined, report) });
      } catch (error) {
        return failure(error);
      }
    }
  );

  server.registerTool(
    'run_set',
    {
      title: 'Run a starter set',
      description:
        'Starts ingesting a starter set into a worktree and returns a job at once. Prerequisites are checked first; nothing runs if one fails. Sets marked longRunning keep ingesting until stop_job is called. Sets with "resources" also create their Kibana objects (e.g. an SLO and a burn-rate rule, tagged data-hub) once the first documents arrive; do not create those yourself. Re-running is safe: existing objects are reused. Poll get_job for progress.',
      inputSchema: { setId: z.string(), worktree: worktreeArg },
    },
    async ({ setId, worktree }) => {
      try {
        const set = getSet(setId);
        const config = resolve(worktree);
        const report = await checkPrerequisites(set, config, probes);
        if (!report.ready) {
          return json({ started: false, prerequisites: report, nextSteps: afterRunSet(set, undefined, report) });
        }
        const job = runner.start(set, config);
        return json({ started: true, job: jobView(job), nextSteps: afterRunSet(set, job, report) });
      } catch (error) {
        return failure(error);
      }
    }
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
    async ({ jobId, tail }) => {
      try {
        return json(fullJob(runner.get(jobId), tail));
      } catch (error) {
        return failure(error);
      }
    }
  );

  server.registerTool(
    'list_jobs',
    {
      title: 'List jobs',
      description: 'Lists jobs started since the hub started, newest last, each with its next steps.',
      inputSchema: {},
    },
    async () => json(runner.list().map((job) => ({ ...jobView(job, 3), nextSteps: forJob(job, getSet(job.setId)) })))
  );

  server.registerTool(
    'stop_job',
    {
      title: 'Stop a job',
      description:
        'Stops a running job, e.g. a long-running ingestion. Data already ingested stays in ES. Job ids look like "job-1".',
      inputSchema: { jobId: z.string() },
    },
    async ({ jobId }) => {
      try {
        return json(fullJob(runner.stop(jobId)));
      } catch (error) {
        return failure(error);
      }
    }
  );

  server.registerTool(
    'cleanup_resources',
    {
      title: 'Clean up hub-created Kibana objects',
      description:
        'Deletes the burn-rate rules and SLOs the hub created (tagged data-hub) in a worktree, for one set or for all sets. Ingested data stays in ES. Objects created by hand are never touched.',
      inputSchema: {
        worktree: worktreeArg,
        setId: z.string().optional().describe('Only this set\'s objects. Omit to remove everything the hub created.'),
      },
    },
    async ({ worktree, setId }) => {
      try {
        if (setId) getSet(setId);
        const result = await cleanupResources(resolve(worktree), setId, deps.resourceDeps);
        return json({
          ...result,
          nextSteps: afterCleanup(result.deletedRules.length + result.deletedSlos.length),
        });
      } catch (error) {
        return failure(error);
      }
    }
  );

  server.registerTool(
    'resources_status',
    {
      title: 'Status of hub-created SLOs and rules',
      description:
        'Reads from Kibana the current status of every SLO the hub created in a worktree (Healthy, Degrading, Violated or No data, with SLI value and remaining error budget) and of every burn-rate rule (active alerts on its last run). Use this whenever the developer asks how an SLO or alert is doing.',
      inputSchema: { worktree: worktreeArg },
    },
    async ({ worktree }) => {
      try {
        const status = await resourcesStatus(resolve(worktree), deps.resourceDeps);
        return json({ ...status, nextSteps: afterResourcesStatus(status.slos, status.rules.length) });
      } catch (error) {
        return failure(error);
      }
    }
  );

  server.registerTool(
    'reset_data',
    {
      title: 'Reset a set\'s data',
      description:
        'Deletes the data a starter set ingested in a worktree, so the next run starts fresh. Some sets share indices (slo-healthy and slo-burning): both lose their data, and the result says so. Refuses while a job is still writing. Confirm with the developer before calling it. Run cleanup_resources first so old SLO results go too.',
      inputSchema: { setId: z.string(), worktree: worktreeArg },
    },
    async ({ setId, worktree }) => {
      try {
        const result = await resetData(getSet(setId), resolve(worktree), runner.list(), deps.resourceDeps);
        return json({ ...result, nextSteps: afterReset(result.affectedSets, result.deletedIndices.length) });
      } catch (error) {
        return failure(error);
      }
    }
  );

  server.registerTool(
    'verify_set',
    {
      title: 'Verify a starter set',
      description:
        'Counts the set\'s documents in Elasticsearch to confirm the data arrived. When it succeeds, show the developer the "explore" links (Discover first) before suggesting anything else, such as stopping the job.',
      inputSchema: { setId: z.string(), worktree: worktreeArg },
    },
    async ({ setId, worktree }) => {
      try {
        const set = getSet(setId);
        const config = resolve(worktree);
        const result = await verifySet(set, config);
        return json({
          ...result,
          ...(result.ok ? { explore: exploreLinks(set, config) } : {}),
          nextSteps: afterVerify(result.ok),
        });
      } catch (error) {
        return failure(error);
      }
    }
  );

  return server;
}
