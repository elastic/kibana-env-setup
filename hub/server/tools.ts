import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { recommend } from '../core/advisor.ts';
import { getSet, listSets } from '../core/catalog.ts';
import { checkPrerequisites, defaultProbes } from '../core/prereqs.ts';
import type { Probes } from '../core/prereqs.ts';
import type { Runner } from '../core/runner.ts';
import type { Job, WorktreeConfig } from '../core/types.ts';
import { verifySet } from '../core/verify.ts';
import { exploreLinks } from '../core/links.ts';
import { cleanupResources } from '../core/resources.ts';
import type { ResourceDeps } from '../core/resources.ts';
import { findWorktreePaths, loadWorktree, resolveWorktree, toInfo } from '../core/worktree.ts';

export interface HubDeps {
  runner: Runner;
  resolveWorktree?: (nameOrPath: string) => WorktreeConfig;
  listWorktrees?: () => WorktreeConfig[];
  probes?: Probes;
  resourceDeps?: ResourceDeps;
}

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
  const withLinks = (job: Job, tail?: number) => ({ ...jobView(job, tail), explore: linksFor(job) });

  const server = new McpServer({ name: 'kibana-data-hub', version: '0.1.0' });

  server.registerTool(
    'list_sets',
    {
      title: 'List starter sets',
      description:
        'Lists the starter data sets for Kibana Observability development: what each one ingests ("contents" describes the generated data in plain words), what it needs (Kibana, Docker, stateful ES) and which break/fix scenarios apply. When the developer asks what a set contains, answer from "contents".',
      inputSchema: {},
    },
    async () => json(listSets())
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
    async ({ useCase }) => json(recommend(useCase, listSets()))
  );

  server.registerTool(
    'list_worktrees',
    {
      title: 'List Kibana worktrees',
      description:
        'Lists the Kibana checkouts this dev environment knows about, with Kibana port, ES host and whether ES is remote or serverless. Credentials are never returned.',
      inputSchema: {},
    },
    async () => {
      try {
        return json(listAll().map(toInfo));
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
        'Checks whether a worktree is ready for a starter set (Kibana reachable, Docker running, stateful ES). Call this before run_set and report any failed check with its fix.',
      inputSchema: { setId: z.string(), worktree: worktreeArg },
    },
    async ({ setId, worktree }) => {
      try {
        return json(await checkPrerequisites(getSet(setId), resolve(worktree), probes));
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
        'Starts ingesting a starter set into a worktree and returns a job at once. Prerequisites are checked first; nothing runs if one fails. Sets marked longRunning keep ingesting until stop_job is called. Sets with "resources" also create their Kibana objects (e.g. an SLO and a burn-rate rule, tagged data-hub) once the first documents arrive; do not create those yourself. Poll get_job for progress.',
      inputSchema: { setId: z.string(), worktree: worktreeArg },
    },
    async ({ setId, worktree }) => {
      try {
        const set = getSet(setId);
        const config = resolve(worktree);
        const report = await checkPrerequisites(set, config, probes);
        if (!report.ready) return json({ started: false, prerequisites: report });
        return json({ started: true, job: jobView(runner.start(set, config)) });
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
        'Returns a job\'s status, current step and the last log lines. Job ids look like "job-1" (from run_set or list_jobs). Status "running" with phase "ingesting" means data is flowing. "resources" shows the Kibana objects the set creates (waiting for data, creating, created or failed with the reason). When "explore" links are present, offer them to the developer as the next step.',
      inputSchema: {
        jobId: z.string(),
        tail: z.number().int().min(1).max(200).optional().describe('Number of log lines (default 20)'),
      },
    },
    async ({ jobId, tail }) => {
      try {
        return json(withLinks(runner.get(jobId), tail));
      } catch (error) {
        return failure(error);
      }
    }
  );

  server.registerTool(
    'list_jobs',
    {
      title: 'List jobs',
      description: 'Lists jobs started since the hub started, newest last.',
      inputSchema: {},
    },
    async () => json(runner.list().map((job) => jobView(job, 3)))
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
        return json(jobView(runner.stop(jobId)));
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
        return json(await cleanupResources(resolve(worktree), setId, deps.resourceDeps));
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
        return json(result.ok ? { ...result, explore: exploreLinks(set, config) } : result);
      } catch (error) {
        return failure(error);
      }
    }
  );

  return server;
}
