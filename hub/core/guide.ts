import type { Recommendation } from './advisor.ts';
import type { Job, PrerequisiteReport, StarterSet } from './types.ts';

/**
 * Suggestions for what to do next, based on the current state. Every tool returns
 * them, so a developer who doesn't know what to ask always has two or three
 * concrete options, whether they use Claude, Agent Builder or the web UI.
 */

const created = (set: StarterSet) =>
  set.resources?.burnRateRule ? 'an SLO and a burn-rate rule' : set.resources ? 'an SLO' : undefined;

export function afterListWorktrees(up: string[], total: number): string[] {
  if (total === 0) {
    return ['No Kibana checkouts found. Create one with ~/dev-start.sh new <branch>, then ask again.'];
  }
  if (up.length === 0) {
    return [
      'No Kibana is running. Start one with ~/dev-start.sh (or ~/dev-start.sh restart <name>), wait for it to come up, then ask again.',
    ];
  }
  return [
    `Kibana is up in: ${up.join(', ')}. Starter sets can only run there.`,
    'Not sure which set you need? Describe what you are working on, e.g. "what should I use to test SLO burn rate alerts?".',
    'Or list the sets and what each one contains.',
  ];
}

export function afterRecommend(recs: Recommendation[]): string[] {
  if (recs.length === 0) {
    return [
      'No starter set fits that description. List the sets to see all of them, or describe the feature in other words.',
    ];
  }
  const [top, second] = recs;
  return [
    `Run ${top.id} on a worktree where Kibana is up (list the worktrees to see which ones are).`,
    ...(second ? [`Alternative: ${second.id} (${second.title}).`] : []),
    'Ask what a set contains before running it, if you want to know what data you will get.',
  ];
}

export function afterRunSet(set: StarterSet, job: Job | undefined, report: PrerequisiteReport): string[] {
  if (!job) {
    const failed = report.checks.filter((c) => !c.ok).map((c) => c.detail);
    return [...failed.map((d) => `Fix first: ${d}`), 'Then run the set again.'];
  }
  const objects = created(set);
  return [
    `Data is starting. In about 30 seconds, check the status of ${job.id}.`,
    ...(objects
      ? [`The set creates ${objects} as soon as the first documents arrive. Re-running later is safe: existing objects are reused.`]
      : []),
  ];
}

export function forJob(job: Job, set: StarterSet): string[] {
  const longRunning = set.steps.some((s) => s.longRunning);
  const stopHint = 'When you are done, stop the job. The data already ingested stays.';
  const objects = created(set);

  if (job.status === 'failed') {
    return [
      `The job failed: ${job.error ?? 'see the last log lines'}. The log lines above usually show why.`,
      'Fix the cause and run the set again. Nothing needs cleaning up.',
    ];
  }
  if (job.status === 'stopped') {
    return [
      'The job is stopped. The data already ingested stays in Elasticsearch.',
      ...(job.resources?.items.length
        ? [`The ${objects} it created are still in Kibana. Clean up the hub resources to remove them.`]
        : []),
      'Run the set again to resume ingesting.',
    ];
  }
  if (job.phase === 'setup') {
    return [`Setting up (step ${job.currentStep} of ${job.totalSteps}: ${job.stepDescription}). Check again in a minute.`];
  }

  const resources = job.resources;
  if (resources && (resources.status === 'waiting' || resources.status === 'creating')) {
    const capitalized = objects ? objects[0].toUpperCase() + objects.slice(1) : 'Its Kibana objects';
    return [`Data is flowing. ${capitalized} will be created as soon as the first documents arrive: check again in 30 seconds.`];
  }
  if (resources?.status === 'failed') {
    return [
      `The data is flowing, but creating ${objects} failed: ${resources.error}.`,
      'Run the set again once the cause is fixed. Existing objects are reused.',
      ...(longRunning ? [stopHint] : []),
    ];
  }
  return [...set.tryNext, ...(longRunning ? [stopHint] : [])];
}

export function afterVerify(ok: boolean): string[] {
  return ok
    ? ['The data is there. Open the links, Discover first, to see it.']
    : ['No data yet. If the job is running, wait a minute and verify again; check the job status for errors.'];
}

export function afterCleanup(deleted: number): string[] {
  return deleted > 0
    ? ['Done. Run a set again any time: it recreates its SLO and rule.']
    : ['Nothing to clean up: the hub has not created any SLOs or rules in this worktree.'];
}

export function afterResourcesStatus(slos: Array<{ name: string; status: string }>, ruleCount: number): string[] {
  if (slos.length === 0 && ruleCount === 0) {
    return ['The hub has not created any SLOs or rules here yet. Run slo-healthy or slo-burning to get some.'];
  }
  const steps: string[] = [];
  if (slos.some((s) => s.status === 'NO_DATA' || s.status === 'UNKNOWN')) {
    steps.push('Kibana updates SLO summaries about once a minute. A new SLO can show No data at first: check again shortly.');
  }
  const healthyLooksWrong = slos.find((s) => s.name.includes('(slo-healthy)') && s.status === 'VIOLATED');
  if (healthyLooksWrong) {
    steps.push(
      'The slo-healthy SLO should not be Violated. It is probably still counting data from an older run. For a clean start: stop the jobs, clean up the hub resources, reset the data, then run the set again.'
    );
  }
  steps.push('Open an SLO or rule with its link to see the details in Kibana.');
  return steps;
}

/** For a reset preview: say what would go, including other sets' data, and ask before deleting. */
export function afterResetPreview(setId: string, affectedSets: string[], indices: string[]): string[] {
  if (indices.length === 0) return [`There is no ${setId} data to delete, so there is nothing to reset.`];
  const others = affectedSets.filter((id) => id !== setId);
  const shared = others.length
    ? ` ${others.join(' and ')} ${others.length === 1 ? 'uses' : 'use'} the same indices, so ${others.length === 1 ? 'it loses its' : 'they lose their'} data too.`
    : '';
  return [
    `Nothing is deleted yet. Resetting ${setId} deletes ${indices.length} ${indices.length === 1 ? 'index' : 'indices'}.${shared}`,
    'Tell the developer this in plain words and ask whether to go ahead. Only if they agree, call reset_data again with confirm: true.',
  ];
}

export function afterReset(affectedSets: string[], deleted: number): string[] {
  if (deleted === 0) return ['There was no data to delete. Run the set to ingest fresh data.'];
  return [
    `Data deleted for ${affectedSets.join(' and ')} (they share the same indices).`,
    'Run the set again: it backfills the last 24 hours and its SLO starts from clean data.',
  ];
}

export function afterSetupAgentBuilder(agentName: string, worktree: string, missingOnHub: string[]): string[] {
  return [
    `Open the link to start a chat with "${agentName}" in the ${worktree} Kibana and ask it for test data, for example "I need SLO burn rate test data".`,
    ...(missingOnHub.length
      ? [`These tools were not found on the hub, so the agent does not have them: ${missingOnHub.join(', ')}. Restart the hub on the latest code and run the setup again.`]
      : []),
    'Run the setup again any time something looks broken (a deleted tool, a restarted hub on another port): it repairs instead of duplicating.',
  ];
}

/** Text of the getting-started prompt, shown as a slash command in Claude Code. */
export const GETTING_STARTED = `I am a Kibana developer and I want test data for what I'm working on, but I don't know where to start. Guide me with the kibana-data-hub tools, one step at a time:

1. Call list_worktrees and tell me which of my Kibanas are running. If none is, tell me how to start one and stop there.
2. Call list_sets and show me each starter set in one line: what it is for and what it needs.
3. Ask me one question: what am I working on or testing? Then call recommend with my answer and suggest the best set, saying why in one sentence.
4. Offer to run it on a worktree where Kibana is up. Only run it after I say yes.
5. After each tool call, tell me the nextSteps from the result in plain words, so I always know what I can do next.

Keep every answer short.`;
