import type { StarterSet, WorktreeConfig } from './types.ts';

/**
 * Starting and stopping the servers of a worktree, run as one-step jobs so their output shows
 * up in Jobs like everything else. The commands are fixed here: a caller picks start or stop
 * and a worktree, never a command. Page only on purpose: an agent must not stop a Kibana on a guess.
 */
export type ServersAction = 'start' | 'stop';

export const serversSetId = (action: ServersAction) => `servers:${action}`;
export const isServersSetId = (setId: string) => setId.startsWith('servers:');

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
