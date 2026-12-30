import type { Job, Scenario, StarterSet } from './types.ts';

/**
 * Failure scenarios, added one at a time: each is described from what run-data.sh really does
 * and tried on a real Kibana before the next one goes in. `run-data synthetics break all`
 * (chaos mode) is left in the terminal on purpose: overlapping failures teach nothing.
 * No Node imports here: the web page bundles this file.
 */
export const SCENARIOS: Scenario[] = [
  {
    id: 'agent-offline',
    title: 'Agent offline',
    summary: 'Stops the agent container',
    setId: 'synthetics-minimal',
    breaks: 'Stops the Elastic Agent Docker container that runs the private location.',
    youWillSee: [
      'In Fleet, under Agents, the agent turns from Healthy to Offline.',
      'In Synthetics, the monitors turn Stale (or Down) because no new results arrive.',
    ],
    visibleAfter: 'about 5 minutes',
    visibleAfterMinutes: 5,
    waiting: {
      break: 'The agent container is stopped. Fleet has not noticed yet: it marks the agent Offline after a few missed check-ins, then the monitors turn Stale.',
      fix: 'The agent container is running again. Fleet shows it Online within about a minute; each monitor leaves Stale after its next run.',
    },
    lookAt: [
      { label: 'Fleet agents', path: '/app/fleet/agents' },
      { label: 'Synthetics monitors', path: '/app/synthetics' },
    ],
    fixes: 'Starts this worktree\'s stopped Elastic Agent container again. The agent is back within about a minute.',
    requires: ['kibana', 'docker'],
    caveats: [],
  },
  {
    id: 'fleet-degraded',
    title: 'Fleet Server down',
    summary: 'Stops the Fleet Server container',
    setId: 'synthetics-minimal',
    breaks: 'Stops this worktree\'s Fleet Server Docker container. Agents can no longer check in or receive changes.',
    youWillSee: [
      'In Fleet, the agents show Offline: they check in through Fleet Server, so Fleet stops hearing from them.',
      'The agent container is still running with its last configuration and sends results straight to Elasticsearch, so the monitors may keep reporting even though Fleet says Offline.',
      'Changes do not reach the agent: a monitor you add or edit now does not run until Fleet Server is back.',
    ],
    visibleAfter: 'about 5 minutes',
    visibleAfterMinutes: 5,
    waiting: {
      break: 'The Fleet Server container is stopped. Fleet has not noticed yet: after a few missed check-ins it shows the agents Offline, even though the agent container keeps running.',
      fix: 'The Fleet Server container is running again. It and the agent show Online within a minute or two.',
    },
    lookAt: [
      { label: 'Fleet agents', path: '/app/fleet/agents' },
      { label: 'Synthetics monitors', path: '/app/synthetics' },
    ],
    fixes: 'Starts this worktree\'s stopped Fleet Server container again.',
    requires: ['kibana', 'docker'],
    caveats: [],
  },
  {
    id: 'control-api-failed',
    command: 'tbs',
    title: 'Control API failed',
    summary: 'Makes the control API fail',
    setId: 'apm-tbs-basic',
    breaks:
      'Switches the local control API to failing and saves the sampling config again: the config is stored, but the control API call fails.',
    youWillSee: [
      'The saved config has policyState "failed" (the Status tab shows it): it is stored, but the call that applies it failed, so the change did not take effect.',
      'The Kibana log has a warning "apply failed" with "simulated apply failure".',
    ],
    visibleAfter: 'at once',
    visibleAfterMinutes: 0,
    waiting: {
      break: 'The control API is failing and the config was saved again: policyState is "failed".',
      fix: 'The control API works again and the config was saved again: policyState is "synced".',
    },
    lookAt: [{ label: 'APM settings', path: '/app/apm/settings' }],
    fixes: 'Switches the local control API back to normal and saves the config again: policyState becomes "synced".',
    requires: ['kibana'],
    caveats: [
      'Needs the local control API switch (the _local_control_api routes) in the tail-sampling routes of this Kibana, and Kibana running in dev mode (yarn start). It does not exist for a real control API.',
    ],
  },
];

export function getScenario(id: string): Scenario {
  const scenario = SCENARIOS.find((s) => s.id === id);
  if (!scenario) {
    throw new Error(`Unknown scenario "${id}". Use one of these ids: ${SCENARIOS.map((s) => `${s.id} (${s.title})`).join(', ')}.`);
  }
  return scenario;
}

export const scenarioSetId = (id: string, action: 'break' | 'fix') => `scenario:${id}:${action}`;

/**
 * The runner runs sets, so a break or fix is wrapped as a one-step set. The arguments are fixed
 * here: a caller can pick a scenario but never supply its own command.
 */
export function scenarioAsSet(scenario: Scenario, action: 'break' | 'fix'): StarterSet {
  return {
    id: scenarioSetId(scenario.id, action),
    title: `${action === 'break' ? 'Break' : 'Fix'}: ${scenario.title}`,
    tagline: scenario.summary,
    summary: action === 'break' ? scenario.breaks : scenario.fixes,
    contents: [],
    useCases: [],
    tags: [],
    requires: scenario.requires,
    steps: [
      {
        description: `${action === 'break' ? 'Inject' : 'Revert'} the "${scenario.id}" scenario`,
        args: [scenario.command ?? 'synthetics', action, scenario.id],
        longRunning: false,
      },
    ],
    verify: { indexPattern: '', description: '' },
    breakFixScenarios: [],
    tryNext: [],
    explore: [],
  };
}

export type ScenarioState = 'ok' | 'broken' | 'working';

/**
 * Worked out from the jobs, so the page, the agent and Claude can never disagree: a running job
 * means working; otherwise the last job that finished successfully decides. The hub forgets this
 * when it restarts (the real state is in Docker and Fleet), so Fix is always offered.
 */
export interface ScenarioProgress {
  action: 'break' | 'fix';
  message: string;
  /** When the last Break or Fix finished. */
  since: string;
  /** When Kibana should show it (Break only). */
  expectedBy?: string;
}

/**
 * While Kibana catches up after a Break or Fix, what to tell the developer. Undefined once the
 * waiting window is over (Break: visibleAfterMinutes; Fix: the same, enough for the next runs).
 */
export function scenarioProgress(
  jobs: Array<Pick<Job, 'worktree' | 'status' | 'scenario' | 'endedAt'>>,
  worktree: string,
  scenario: Scenario,
  now = Date.now()
): ScenarioProgress | undefined {
  const last = jobs
    .filter((j) => j.worktree === worktree && j.scenario?.id === scenario.id && j.status === 'succeeded' && j.endedAt)
    .at(-1);
  if (!last?.scenario || !last.endedAt) return undefined;
  const ended = Date.parse(last.endedAt);
  const window = scenario.visibleAfterMinutes * 60_000;
  if (now - ended > window) return undefined;
  const action = last.scenario.action;
  return {
    action,
    message: scenario.waiting[action],
    since: last.endedAt,
    ...(action === 'break' ? { expectedBy: new Date(ended + window).toISOString() } : {}),
  };
}

export function scenarioState(
  jobs: Array<Pick<Job, 'worktree' | 'status' | 'scenario'>>,
  worktree: string,
  scenarioId: string
): ScenarioState {
  const mine = jobs.filter((j) => j.worktree === worktree && j.scenario?.id === scenarioId);
  if (mine.some((j) => j.status === 'running')) return 'working';
  const lastDone = mine.filter((j) => j.status === 'succeeded').at(-1);
  return lastDone?.scenario?.action === 'break' ? 'broken' : 'ok';
}
