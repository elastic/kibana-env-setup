import type { Job, Scenario, StarterSet } from './types.ts';

/**
 * Failure scenarios, added one at a time: each is described from what run-data.sh really does
 * and tried on a real Kibana before the next one goes in. `run-data synthetics break all`
 * (chaos mode) is left in the terminal on purpose: nine overlapping failures teach nothing.
 * No Node imports here: the web page bundles this file.
 */
export const SCENARIOS: Scenario[] = [
  {
    id: 'agent-offline',
    title: 'Agent offline',
    setId: 'synthetics-minimal',
    breaks: 'Stops the Elastic Agent Docker container that runs the private location.',
    youWillSee: [
      'In Fleet, under Agents, the agent turns from Healthy to Offline.',
      'The monitors keep their mock results, so they can still look Up. Trust the agent health in Fleet, not the monitor status.',
    ],
    visibleAfter: 'about 5 minutes',
    lookAt: [
      { label: 'Fleet agents', path: '/app/fleet/agents' },
      { label: 'Synthetics monitors', path: '/app/synthetics' },
    ],
    fixes: 'Starts the stopped Elastic Agent containers again. The agent is back within about a minute.',
    requires: ['kibana', 'docker', 'stateful'],
    caveats: [
      'Break stops the first Elastic Agent container Docker lists, whether or not it belongs to this worktree. If several worktrees run Synthetics, check which agent went offline.',
      'Fix starts every stopped Elastic Agent container, including other worktrees\'.',
    ],
  },
];

export function getScenario(id: string): Scenario {
  const scenario = SCENARIOS.find((s) => s.id === id);
  if (!scenario) {
    throw new Error(`Unknown scenario "${id}". Available: ${SCENARIOS.map((s) => s.id).join(', ')}.`);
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
    summary: action === 'break' ? scenario.breaks : scenario.fixes,
    contents: [],
    useCases: [],
    tags: [],
    requires: scenario.requires,
    steps: [
      {
        description: `${action === 'break' ? 'Inject' : 'Revert'} the "${scenario.id}" scenario`,
        args: ['synthetics', action, scenario.id],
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
