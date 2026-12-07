import { recommend } from '../core/advisor.ts';
import { getSet, listSets } from '../core/catalog.ts';
import {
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
      const worktrees = await Promise.all(
        configs.map(async (config) => ({ ...toInfo(config), kibanaUp: (await probes.kibana(config)).ok }))
      );
      const up = worktrees.filter((w) => w.kibanaUp).map((w) => w.name);
      return { worktrees, nextSteps: afterListWorktrees(up, worktrees.length) };
    },

    async checkPrerequisites(setId: string, worktree: string) {
      const set = getSet(setId);
      const report = await checkPrerequisites(set, resolve(worktree), probes);
      return { ...report, nextSteps: afterRunSet(set, undefined, report) };
    },

    async runSet(setId: string, worktree: string) {
      const set = getSet(setId);
      const config = resolve(worktree);
      const report = await checkPrerequisites(set, config, probes);
      if (!report.ready) {
        return { started: false, prerequisites: report, nextSteps: afterRunSet(set, undefined, report) };
      }
      const job = runner.start(set, config);
      return { started: true, job: jobView(job), nextSteps: afterRunSet(set, job, report) };
    },

    getJob(jobId: string, tail?: number) {
      return fullJob(runner.get(jobId), tail);
    },

    listJobs(tail = 3) {
      return runner.list().map((job) => fullJob(job, tail));
    },

    stopJob(jobId: string) {
      return fullJob(runner.stop(jobId));
    },

    async cleanupResources(worktree: string, setId?: string) {
      if (setId) getSet(setId);
      const result = await cleanupResources(resolve(worktree), setId, deps.resourceDeps);
      return { ...result, nextSteps: afterCleanup(result.deletedRules.length + result.deletedSlos.length) };
    },

    async resourcesStatus(worktree: string) {
      const status = await resourcesStatus(resolve(worktree), deps.resourceDeps);
      return { ...status, nextSteps: afterResourcesStatus(status.slos, status.rules.length) };
    },

    async resetData(setId: string, worktree: string) {
      const result = await resetData(getSet(setId), resolve(worktree), runner.list(), deps.resourceDeps);
      return { ...result, nextSteps: afterReset(result.affectedSets, result.deletedIndices.length) };
    },

    async verifySet(setId: string, worktree: string) {
      const set = getSet(setId);
      const config = resolve(worktree);
      const result = await verifySet(set, config);
      return {
        ...result,
        ...(result.ok ? { explore: exploreLinks(set, config) } : {}),
        nextSteps: afterVerify(result.ok),
      };
    },
  };
}

export type HubService = ReturnType<typeof createService>;
