import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Runner } from '../core/runner.ts';
import type { Probes } from '../core/prereqs.ts';
import type { WorktreeConfig } from '../core/types.ts';
import { createService } from '../server/service.ts';
import { CONFIG } from './helpers.ts';

const worktree = (name: string): WorktreeConfig => ({ ...CONFIG, name });

/** Kibana counts as running only in the worktrees named in `up`. */
function serviceWith(names: string[], up: string[]) {
  const configs = names.map(worktree);
  const probes: Probes = {
    kibana: async (config) => ({ ok: up.includes(config.name), detail: '' }),
    docker: async () => ({ ok: true, detail: 'up' }),
  };
  return createService({
    runner: new Runner(),
    probes,
    listWorktrees: () => configs,
    resolveWorktree: (name) => {
      const found = configs.find((c) => c.name === name);
      if (!found) throw new Error(`Unknown worktree "${name}"`);
      return found;
    },
  });
}

test('an omitted worktree defaults to the only one with Kibana running', async () => {
  const service = serviceWith(['a', 'b', 'c'], ['b']);
  const report = await service.checkPrerequisites('slo-burning');
  assert.equal(report.ready, true);
  assert.equal(report.worktree, 'b', 'the result says which worktree was used');
});

test('an empty worktree is treated as omitted', async () => {
  const service = serviceWith(['a', 'b'], ['b']);
  const report = await service.checkPrerequisites('slo-burning', '  ');
  assert.equal(report.ready, true);
});

test('with no Kibana running, the call fails and says so', async () => {
  const service = serviceWith(['a', 'b'], []);
  await assert.rejects(service.checkPrerequisites('slo-burning'), /No worktree has Kibana running/);
});

test('with several running, the call fails and names them', async () => {
  const service = serviceWith(['a', 'b', 'c'], ['a', 'c']);
  await assert.rejects(service.checkPrerequisites('slo-burning'), /More than one worktree.*a, c/);
});

test('a named worktree is used as given, even when others run Kibana', async () => {
  const service = serviceWith(['a', 'b'], ['a', 'b']);
  const report = await service.checkPrerequisites('slo-burning', 'a');
  assert.equal(report.ready, true);
  await assert.rejects(service.checkPrerequisites('slo-burning', 'agent_builder'), /Unknown worktree "agent_builder"/);
});
