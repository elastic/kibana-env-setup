import type { Job, StarterSet, WorktreeConfig } from './types.ts';

/**
 * Starting and stopping the servers of a worktree, run as one-step jobs so their output shows
 * up in Jobs like everything else. The commands are fixed here: a caller picks start or stop
 * and a worktree, never a command. Page only on purpose: an agent must not stop a Kibana on a guess.
 */
export type ServersAction = 'start' | 'stop';

export const serversSetId = (action: ServersAction) => `servers:${action}`;
export const isServersSetId = (setId: string) => setId.startsWith('servers:');

/** How long after a successful start Kibana still counts as "starting" before it is plain "down". */
export const STARTUP_WINDOW_MINUTES = 15;

/**
 * True while Kibana is on its way up: the last start or stop job of this worktree is a start that
 * launched fine, it ended less than STARTUP_WINDOW_MINUTES ago, and Kibana is not answering yet.
 * Worked out from the jobs and the clock, like a scenario's waiting state, so the start job itself
 * stays short and never blocks a Stop or Restart. The hub forgets this when it restarts.
 */
export function serversStarting(
  jobs: Array<Pick<Job, 'setId' | 'worktree' | 'status' | 'endedAt'>>,
  worktree: string,
  kibanaUp: boolean,
  now = Date.now()
): boolean {
  if (kibanaUp) return false;
  const last = jobs.filter((j) => j.worktree === worktree && isServersSetId(j.setId)).at(-1);
  if (!last || last.setId !== serversSetId('start') || last.status !== 'succeeded' || !last.endedAt) return false;
  return now - Date.parse(last.endedAt) < STARTUP_WINDOW_MINUTES * 60_000;
}

export function serversAsSet(action: ServersAction, config: WorktreeConfig): StarterSet {
  const title = action === 'start' ? 'Start Kibana and ES' : 'Stop Kibana and ES';
  return {
    id: serversSetId(action),
    title,
    tagline: title,
    summary:
      action === 'start'
        ? 'Starts (or restarts) Elasticsearch and Kibana in this worktree with dev-start.sh.'
        : 'Stops Elasticsearch and Kibana in this worktree. The session, worktree and data stay.',
    contents: [],
    useCases: [],
    tags: [],
    requires: [],
    steps: [
      {
        description: title,
        program: 'dev-start',
        // The worktree folder identifies its tmux session; --no-attach because the hub has no terminal.
        args: action === 'start' ? ['restart', config.path, '--no-attach'] : ['stop', config.path],
        longRunning: false,
      },
    ],
    verify: { indexPattern: '', description: '' },
    breakFixScenarios: [],
    tryNext: [],
    explore: [],
  };
}
