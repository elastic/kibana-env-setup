import { recommend } from '../core/advisor.ts';
import { getSet, listSets } from '../core/catalog.ts';
import { SCENARIOS, getScenario, scenarioAsSet, scenarioState } from '../core/scenarios.ts';
import { syntheticsStatus } from '../core/synthetics.ts';
import { tbsStatus } from '../core/tbs.ts';
import {
  SCENARIO_INTRO,
  afterSyntheticsStatus,
  afterTbsStatus,
  afterCleanup,
  afterListWorktrees,
  afterScenarioStart,
  forScenarioJob,
  afterRecommend,
  afterReset,
  afterResetPreview,
  afterResourcesStatus,
  afterRunSet,
  afterSetupAgentBuilder,
  afterVerify,
  forJob,
} from '../core/guide.ts';
import { setupAgentBuilder } from '../core/agent-builder.ts';
import { isServersSetId, serversAsSet } from '../core/servers.ts';
import type { ServersAction } from '../core/servers.ts';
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
  /** Port the hub listens on, for the URL Kibana's connector gets. Defaults to 7801. */
  hubPort?: () => number;
}

function jobView(job: Job, tail = 20) {
  const { log, ...rest } = job;
  return { ...rest, logTail: log.slice(-tail) };
}

/**
 * Everything the hub can do, as plain functions returning plain objects (each with
 * nextSteps). The MCP tools and the web API are thin wrappers around this, so Claude,
 * Agent Builder and the UI always behave the same.
 */
export function createService(deps: HubDeps) {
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

  /**
   * Tools may leave the worktree out. Then the one whose Kibana is running is used; with none or
   * several running, the developer has to say which. Agents otherwise guess a name from the page
   * they are on (Agent Builder tried "agent_builder").
   */
  const pickWorktree = async (worktree?: string): Promise<string> => {
    if (worktree?.trim()) return worktree;
    const up = (
      await Promise.all(listAll().map(async (config) => ((await probes.kibana(config)).ok ? config.name : undefined)))
    ).filter((name): name is string => name !== undefined);
    if (up.length === 1) return up[0];
    if (up.length === 0) {
      throw new Error(
        'No worktree has Kibana running. Start Kibana in the worktree you want, or give its name (list_worktrees shows the options).'
      );
    }
    throw new Error(`More than one worktree has Kibana running (${up.join(', ')}). Ask the developer which one to use.`);
  };

  /** Links only once data is flowing or the set finished; a failed job has nothing to look at. */
  const linksFor = (job: Job) => {
    if (job.scenario) {
      if (job.status !== 'succeeded') return undefined;
      try {
        const { kibanaUrl } = resolve(job.worktree);
        return getScenario(job.scenario.id).lookAt.map(({ label, path }) => ({ label, url: `${kibanaUrl}${path}` }));
      } catch {
        return undefined;
      }
    }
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

  const serversJobSteps = (job: Job): string[] =>
    job.status === 'running'
      ? ['Still working. The output below updates as it runs.']
      : job.status === 'succeeded'
        ? [
            job.setId === 'servers:start'
              ? 'Started. Kibana can take a few minutes to answer: the menu at the top shows "Kibana starting…", then "Kibana up".'
              : 'Stopped. The menu at the top shows Kibana and ES as down.',
          ]
        : [`It did not finish: ${job.error ?? 'see the output above'}.`];

  const fullJob = (job: Job, tail?: number) => ({
    ...jobView(job, tail),
    explore: linksFor(job),
    nextSteps: job.scenario
      ? forScenarioJob(job, getScenario(job.scenario.id))
      : isServersSetId(job.setId)
        ? serversJobSteps(job)
        : forJob(job, getSet(job.setId)),
  });

  /** Break or fix one scenario. The same checks as for a set, plus: one job per scenario at a time. */
  const runScenario = async (action: 'break' | 'fix', scenarioId: string, worktree?: string) => {
    const scenario = getScenario(scenarioId);
    const config = resolve(await pickWorktree(worktree));
    if (scenarioState(runner.list(), config.name, scenario.id) === 'working') {
      throw new Error(`A job for "${scenario.id}" is still running in ${config.name}. Check its status first.`);
    }
    const set = scenarioAsSet(scenario, action);
    const report = await checkPrerequisites(set, config, probes);
    if (!report.ready) {
      return {
        started: false,
        worktree: config.name,
        prerequisites: report,
        nextSteps: afterScenarioStart(scenario, action, undefined, report),
      };
    }
    const job = runner.start(set, config, { id: scenario.id, action });
    return {
      started: true,
      worktree: config.name,
      job: jobView(job),
      nextSteps: afterScenarioStart(scenario, action, job, report),
    };
  };

  return {
    listSets() {
      return {
        sets: listSets(),
        nextSteps: [
          'Describe what you are working on to get a recommendation, or pick a set and run it on a worktree where Kibana is up.',
        ],
      };
    },

    recommend(useCase: string) {
      const recommendations = recommend(useCase, listSets());
      return { recommendations, nextSteps: afterRecommend(recommendations) };
    },

    async listWorktrees() {
      const configs = listAll();
      // Docker only matters for serverless ES, and one answer serves every worktree.
      const dockerUp = configs.some((c) => c.isServerless) ? (await probes.docker()).ok : undefined;
      const worktrees = await Promise.all(
        configs.map(async (config) => {
          const [kibana, es] = await Promise.all([probes.kibana(config), probes.es?.(config)]);
          return {
            ...toInfo(config),
            kibanaUp: kibana.ok,
            // Left out when the hub cannot tell (no ES probe, or Docker not relevant here).
            ...(es ? { esUp: es.ok } : {}),
            ...(config.isServerless && dockerUp !== undefined ? { dockerUp } : {}),
          };
        })
      );
      const up = worktrees.filter((w) => w.kibanaUp).map((w) => w.name);
      return { worktrees, nextSteps: afterListWorktrees(up, worktrees.length) };
    },

    /**
     * Start (or restart) or stop Elasticsearch and Kibana of one worktree. Used by the page only:
     * it is not an MCP tool, so an agent cannot stop a Kibana on a guess.
     */
    async serversAction(action: ServersAction, worktree: string) {
      const config = resolve(worktree);
      const busy = runner
        .list()
        .find((j) => j.status === 'running' && isServersSetId(j.setId) && j.worktree === config.name);
      if (busy) {
        throw new Error(`"${busy.setId.replace('servers:', '')}" is still running in ${config.name}. Wait for it to finish (see Jobs).`);
      }
      if (action === 'start' && config.isServerless) {
        const docker = await probes.docker();
        if (!docker.ok) {
          return {
            started: false,
            worktree: config.name,
            nextSteps: ['Docker is not running, and serverless ES needs it. Start Rancher Desktop (or Docker Desktop), wait until it is ready, then start again.'],
          };
        }
      }
      const job = runner.start(serversAsSet(action, config), config);
      return {
        started: true,
        worktree: config.name,
        job: jobView(job),
        nextSteps: [
          action === 'start'
            ? 'Starting. Kibana takes a few minutes to come up; the page shows it as up once it answers. Output is under Jobs.'
            : 'Stopping. Output is under Jobs.',
        ],
      };
    },

    /** The canonical name of a worktree given by name or path. Throws for unknown ones. */
    worktreeName(nameOrPath: string): string {
      return resolve(nameOrPath).name;
    },

    // Every worktree-scoped result says which worktree it acted on: the worktree can be picked
    // for the caller, and the developer and the agent must be able to see which one it was.

    async checkPrerequisites(setId: string, worktree?: string) {
      const set = getSet(setId);
      const config = resolve(await pickWorktree(worktree));
      const report = await checkPrerequisites(set, config, probes);
      return { ...report, worktree: config.name, nextSteps: afterRunSet(set, undefined, report) };
    },

    async runSet(setId: string, worktree?: string) {
      const set = getSet(setId);
      const config = resolve(await pickWorktree(worktree));
      const report = await checkPrerequisites(set, config, probes);
      if (!report.ready) {
        return {
          started: false,
          worktree: config.name,
          prerequisites: report,
          nextSteps: afterRunSet(set, undefined, report),
        };
      }
      const job = runner.start(set, config);
      return { started: true, worktree: config.name, job: jobView(job), nextSteps: afterRunSet(set, job, report) };
    },

    getJob(jobId: string, tail?: number) {
      return fullJob(runner.get(jobId), tail);
    },

    listJobs(tail = 3) {
      return runner.list().map((job) => fullJob(job, tail));
    },

    stopJob(jobId: string) {
      // Cancelling a start or stop halfway can leave Kibana stopped and ES running (or the reverse).
      if (isServersSetId(runner.get(jobId).setId)) {
        throw new Error('A start or stop of the servers cannot be cancelled: it finishes on its own within a minute or two.');
      }
      return fullJob(runner.stop(jobId));
    },

    async cleanupResources(worktree?: string, setId?: string) {
      if (setId) getSet(setId);
      const config = resolve(await pickWorktree(worktree));
      const result = await cleanupResources(config, setId, deps.resourceDeps);
      return {
        ...result,
        worktree: config.name,
        nextSteps: afterCleanup(result.deletedRules.length + result.deletedSlos.length),
      };
    },

    async resourcesStatus(worktree?: string) {
      const config = resolve(await pickWorktree(worktree));
      const status = await resourcesStatus(config, deps.resourceDeps);
      return { ...status, worktree: config.name, nextSteps: afterResourcesStatus(status.slos, status.rules.length) };
    },

    /** Without confirm: a preview that deletes nothing. The web UI confirms in its own dialog. */
    async resetData(setId: string, worktree?: string, confirm = false) {
      const set = getSet(setId);
      const config = resolve(await pickWorktree(worktree));
      const result = await resetData(set, config, runner.list(), { ...deps.resourceDeps, confirm });
      return {
        ...result,
        worktree: config.name,
        nextSteps: result.deleted
          ? afterReset(result.affectedSets, result.deletedIndices.length)
          : afterResetPreview(set.id, result.affectedSets, result.indices),
      };
    },

    /** Monitors, private locations and Fleet agents in a worktree: the Synthetics counterpart of resourcesStatus. */
    async syntheticsStatus(worktree?: string) {
      const config = resolve(await pickWorktree(worktree));
      const status = await syntheticsStatus(config, { request: deps.resourceDeps?.request });
      return { ...status, worktree: config.name, nextSteps: afterSyntheticsStatus(status) };
    },

    /** The saved APM tail-based sampling config and whether the control API took it. */
    async tbsStatus(worktree?: string) {
      const config = resolve(await pickWorktree(worktree));
      const status = await tbsStatus(config, { request: deps.resourceDeps?.request });
      return { ...status, worktree: config.name, nextSteps: afterTbsStatus(status) };
    },

    listScenarios() {
      return { scenarios: SCENARIOS, nextSteps: [SCENARIO_INTRO] };
    },

    breakScenario: (scenarioId: string, worktree?: string) => runScenario('break', scenarioId, worktree),
    fixScenario: (scenarioId: string, worktree?: string) => runScenario('fix', scenarioId, worktree),

    /** Connector, tools and agent in the worktree's Kibana. Safe to repeat. */
    async setupAgentBuilder(worktree?: string) {
      const config = resolve(await pickWorktree(worktree));
      const report = await probes.kibana(config);
      if (!report.ok) throw new Error(`Kibana is not reachable for ${config.name}: ${report.detail}. Start it first.`);
      const setup = await setupAgentBuilder(config, deps.hubPort?.() ?? 7801, { request: deps.resourceDeps?.request });
      return { ...setup, nextSteps: afterSetupAgentBuilder(setup.agent.name, config.name, setup.tools.missingOnHub) };
    },

    async verifySet(setId: string, worktree?: string) {
      const set = getSet(setId);
      const config = resolve(await pickWorktree(worktree));
      const result = await verifySet(set, config);
      return {
        ...result,
        worktree: config.name,
        ...(result.ok ? { explore: exploreLinks(set, config) } : {}),
        nextSteps: afterVerify(result.ok),
      };
    },
  };
}

export type HubService = ReturnType<typeof createService>;
