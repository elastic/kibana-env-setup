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

/** What the servers of a worktree are doing right now, as far as the hub's own jobs tell. */
export type ServersActivity = 'starting' | 'restarting' | 'stopping';

/**
 * Looks at the last start or stop job of the worktree:
 * - a start that is running: 'starting', or 'restarting' when Kibana still answers;
 * - a stop that is running: 'stopping';
 * - a start that launched fine less than STARTUP_WINDOW_MINUTES ago while Kibana is not answering
 *   yet: 'starting' (the launch job is short; Kibana needs minutes after it).
 * Worked out from the jobs and the clock, like a scenario's waiting state, so nothing blocks a Stop
 * or Restart. The hub forgets this when it restarts.
 */
export function serversActivity(
  jobs: Array<Pick<Job, 'setId' | 'worktree' | 'status' | 'endedAt'>>,
  worktree: string,
  kibanaUp: boolean,
  now = Date.now()
): ServersActivity | undefined {
  const last = jobs.filter((j) => j.worktree === worktree && isServersSetId(j.setId)).at(-1);
  if (!last) return undefined;
  const isStart = last.setId === serversSetId('start');
  if (last.status === 'running') return isStart ? (kibanaUp ? 'restarting' : 'starting') : 'stopping';
  if (isStart && last.status === 'succeeded' && !kibanaUp && last.endedAt) {
    return now - Date.parse(last.endedAt) < STARTUP_WINDOW_MINUTES * 60_000 ? 'starting' : undefined;
  }
  return undefined;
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
