import { setTimeout as sleep } from 'node:timers/promises';
import type { CommandFor } from '../core/runner.ts';
import type { Probes } from '../core/prereqs.ts';
import type { Job, StarterSet, WorktreeConfig } from '../core/types.ts';

export const CONFIG: WorktreeConfig = {
  name: 'test-wt',
  path: process.cwd(),
  kibanaPort: 5601,
  kibanaUrl: 'http://localhost:5601',
  esHost: 'http://localhost:9200',
  isRemote: false,
  isServerless: false,
  username: 'elastic',
  password: 'topsecret',
};

/** Each step's single arg is a shell snippet, so tests control exit codes and duration. */
export const shellCommand: CommandFor = (step) => ({ cmd: 'sh', args: ['-c', step.args[0]], cwd: process.cwd() });

export function fakeSet(steps: Array<[string, boolean]>, requires: StarterSet['requires'] = []): StarterSet {
  return {
    id: 'fake',
    title: 'Fake',
    tagline: 'Fake',
    summary: 'Fake set',
    contents: [],
    useCases: [],
    tags: [],
    requires,
    steps: steps.map(([script, longRunning], i) => ({ description: `step ${i + 1}`, args: [script], longRunning })),
    verify: { indexPattern: 'fake*', description: 'fake' },
    breakFixScenarios: [],
    tryNext: [],
    explore: [],
  };
}

export const okProbes: Probes = {
  kibana: async () => ({ ok: true, detail: 'up' }),
  docker: async () => ({ ok: true, detail: 'up' }),
};

export async function waitFor(job: Job, predicate: (job: Job) => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate(job)) {
    if (Date.now() > deadline) throw new Error(`timed out; job is ${JSON.stringify(job)}`);
    await sleep(20);
  }
}
