import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Runner } from '../core/runner.ts';
import type { CommandFor } from '../core/runner.ts';
import { SCENARIOS, getScenario, scenarioAsSet, scenarioProgress, scenarioState } from '../core/scenarios.ts';
import type { Job } from '../core/types.ts';
import { startHub } from '../server/app.ts';
import { createService } from '../server/service.ts';
import { CONFIG, okProbes, waitFor } from './helpers.ts';

/** Echoes the run-data.sh arguments instead of touching Docker. */
const echoCommand =
  (script = ''): CommandFor =>
  (step) => ({ cmd: 'sh', args: ['-c', `${script}echo ran ${step.args.join(' ')}`], cwd: process.cwd() });

const failingCommand: CommandFor = () => ({
  cmd: 'sh',
  args: ['-c', 'echo "No synthetics agent container found. Is it running?"; exit 1'],
  cwd: process.cwd(),
});

function makeService(commandFor: CommandFor, probes = okProbes) {
  const runner = new Runner({ commandFor });
  const service = createService({ runner, resolveWorktree: () => CONFIG, listWorktrees: () => [CONFIG], probes });
  return { runner, service };
}

test('a scenario runs fixed arguments: the caller can pick it, never supply a command', () => {
  const set = scenarioAsSet(getScenario('agent-offline'), 'break');
  assert.deepEqual(set.steps.map((s) => s.args), [['synthetics', 'break', 'agent-offline']]);
  assert.equal(set.steps[0].longRunning, false);
  assert.deepEqual(scenarioAsSet(getScenario('agent-offline'), 'fix').steps[0].args, ['synthetics', 'fix', 'agent-offline']);
});

test('a tail-sampling scenario runs the tbs command, not synthetics', () => {
  const scenario = getScenario('control-api-failed');
  assert.deepEqual(scenarioAsSet(scenario, 'break').steps[0].args, ['tbs', 'break', 'control-api-failed']);
  assert.deepEqual(scenarioAsSet(scenario, 'fix').steps[0].args, ['tbs', 'fix', 'control-api-failed']);
  assert.deepEqual(scenario.requires, ['kibana'], 'it needs neither Docker nor a stateful worktree');
});

test('every scenario is a scenario run-data.sh knows and belongs to a real set', async () => {
  const { CATALOG } = await import('../core/catalog.ts');
  for (const scenario of SCENARIOS) {
    const set = CATALOG.find((s) => s.id === scenario.setId);
    assert.ok(set, `${scenario.id}: no set ${scenario.setId}`);
    assert.ok(set.breakFixScenarios.includes(scenario.id), `${scenario.id} is not in ${set.id}.breakFixScenarios`);
    assert.ok(scenario.youWillSee.length > 0 && scenario.fixes && scenario.breaks, `${scenario.id} is missing plain-words text`);
  }
});

test('unknown scenario fails and lists the available ones', async () => {
  const { service } = makeService(echoCommand());
  await assert.rejects(() => service.breakScenario('no-such-thing'), /Unknown scenario "no-such-thing".*agent-offline/);
});

test('state is worked out from the jobs: working, broken, fixed, per worktree', () => {
  const job = (status: Job['status'], action: 'break' | 'fix', worktree = 'a'): Pick<Job, 'worktree' | 'status' | 'scenario'> => ({
    worktree,
    status,
    scenario: { id: 'agent-offline', action },
  });
  assert.equal(scenarioState([], 'a', 'agent-offline'), 'ok');
  assert.equal(scenarioState([job('running', 'break')], 'a', 'agent-offline'), 'working');
  assert.equal(scenarioState([job('succeeded', 'break')], 'a', 'agent-offline'), 'broken');
  assert.equal(scenarioState([job('succeeded', 'break'), job('succeeded', 'fix')], 'a', 'agent-offline'), 'ok');
  // A break that failed broke nothing; a failed fix leaves it broken.
  assert.equal(scenarioState([job('failed', 'break')], 'a', 'agent-offline'), 'ok');
  assert.equal(scenarioState([job('succeeded', 'break'), job('failed', 'fix')], 'a', 'agent-offline'), 'broken');
  assert.equal(scenarioState([job('succeeded', 'break', 'b')], 'a', 'agent-offline'), 'ok');
  assert.equal(scenarioState([{ worktree: 'a', status: 'succeeded' }], 'a', 'agent-offline'), 'ok');
});

test('break starts a job that passes the fixed arguments, then says what to look at', async () => {
  const { runner, service } = makeService(echoCommand());
  const result = await service.breakScenario('agent-offline');
  assert.equal(result.started, true);
  assert.equal(result.worktree, CONFIG.name);
  const job = runner.get(result.job!.id);
  assert.deepEqual(job.scenario, { id: 'agent-offline', action: 'break' });
  await waitFor(job, (j) => j.status === 'succeeded');

  const view = service.getJob(job.id);
  assert.ok(view.logTail.includes('ran synthetics break agent-offline'));
  assert.match(view.nextSteps[0], /Broken\. It shows up in Kibana after about 5 minutes/);
  assert.ok(view.explore?.some((l) => l.url === `${CONFIG.kibanaUrl}/app/fleet/agents`));
  assert.equal(scenarioState(runner.list(), CONFIG.name, 'agent-offline'), 'broken');

  const fixed = await service.fixScenario('agent-offline');
  await waitFor(runner.get(fixed.job!.id), (j) => j.status === 'succeeded');
  assert.match(service.getJob(fixed.job!.id).nextSteps[0], /^Fixed\./);
  assert.equal(scenarioState(runner.list(), CONFIG.name, 'agent-offline'), 'ok');
});

test('a second job for the same scenario is refused while one is running', async () => {
  const { runner, service } = makeService(echoCommand('sleep 0.4; '));
  const first = await service.breakScenario('agent-offline');
  await assert.rejects(() => service.fixScenario('agent-offline'), /still running/);
  await waitFor(runner.get(first.job!.id), (j) => j.status === 'succeeded');
  await service.fixScenario('agent-offline'); // fine once the first one is done
});

test('missing prerequisites start nothing and say what to fix', async () => {
  const dockerDown = { ...okProbes, docker: async () => ({ ok: false, detail: 'Docker is not running or not installed. Start Docker Desktop or Rancher Desktop.' }) };
  const { runner, service } = makeService(echoCommand(), dockerDown);
  const result = await service.breakScenario('agent-offline');
  assert.equal(result.started, false);
  assert.equal(runner.list().length, 0);
  assert.match(result.nextSteps[0], /Fix first: Docker is not running/);
});

test('a failed break says the set must be running first and that nothing needs fixing', async () => {
  const { runner, service } = makeService(failingCommand);
  const result = await service.breakScenario('agent-offline');
  await waitFor(runner.get(result.job!.id), (j) => j.status === 'failed');
  const steps = service.getJob(result.job!.id).nextSteps.join(' ');
  assert.match(steps, /needs synthetics-minimal to be running first/);
  assert.match(steps, /nothing to fix/);
  assert.equal(scenarioState(runner.list(), CONFIG.name, 'agent-offline'), 'ok');
});

test('web API: list, break and fix, with the write header required', async () => {
  const { runner } = makeService(echoCommand());
  const hub = await startHub(
    { runner, resolveWorktree: () => CONFIG, listWorktrees: () => [CONFIG], probes: okProbes },
    0
  );
  try {
    const base = `http://127.0.0.1:${hub.port}`;
    const listed = await (await fetch(`${base}/api/scenarios`)).json();
    assert.equal(listed.scenarios[0].id, 'agent-offline');

    const noHeader = await fetch(`${base}/api/scenarios/break`, { method: 'POST', body: '{}' });
    assert.equal(noHeader.status, 403);

    const post = (path: string, body: unknown) =>
      fetch(`${base}/api/scenarios/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-request': '1' },
        body: JSON.stringify(body),
      });
    const missing = await post('break', { worktree: CONFIG.name });
    assert.equal(missing.status, 400);
    assert.match((await missing.json()).error, /"scenarioId" is required/);

    const broken = await (await post('break', { scenarioId: 'agent-offline', worktree: CONFIG.name })).json();
    assert.equal(broken.started, true);
    await waitFor(runner.get(broken.job.id), (j) => j.status === 'succeeded');
    const fixed = await (await post('fix', { scenarioId: 'agent-offline', worktree: CONFIG.name })).json();
    assert.equal(fixed.started, true);
    await waitFor(runner.get(fixed.job.id), (j) => j.status === 'succeeded');
  } finally {
    await hub.close();
  }
});

test('scenarioProgress: a countdown after Break, a recovery note after Fix, nothing once Kibana caught up', () => {
  const s = getScenario('agent-offline');
  const t0 = Date.parse('2026-12-10T10:00:00Z');
  const done = (action: 'break' | 'fix', at: number) => ({
    worktree: 'a',
    status: 'succeeded' as const,
    scenario: { id: s.id, action },
    endedAt: new Date(at).toISOString(),
  });
  const afterBreak = scenarioProgress([done('break', t0)], 'a', s, t0 + 2 * 60_000);
  assert.equal(afterBreak?.action, 'break');
  assert.equal(afterBreak?.expectedBy, '2026-12-10T10:05:00.000Z');
  assert.match(afterBreak!.message, /Fleet has not noticed yet/);
  assert.equal(scenarioProgress([done('break', t0)], 'a', s, t0 + 6 * 60_000), undefined);
  const afterFix = scenarioProgress([done('break', t0), done('fix', t0 + 60_000)], 'a', s, t0 + 2 * 60_000);
  assert.equal(afterFix?.action, 'fix');
  assert.equal(afterFix?.expectedBy, undefined);
  assert.equal(scenarioProgress([done('break', t0)], 'b', s, t0), undefined);
});

test('fleet-degraded runs the script with its own id and is a separate scenario from agent-offline', () => {
  const s = getScenario('fleet-degraded');
  assert.deepEqual(scenarioAsSet(s, 'break').steps[0].args, ['synthetics', 'break', 'fleet-degraded']);
  assert.deepEqual(scenarioAsSet(s, 'fix').steps[0].args, ['synthetics', 'fix', 'fleet-degraded']);
  const broke = { worktree: 'a', status: 'succeeded' as const, scenario: { id: 'fleet-degraded', action: 'break' as const } };
  assert.equal(scenarioState([broke], 'a', 'fleet-degraded'), 'broken');
  assert.equal(scenarioState([broke], 'a', 'agent-offline'), 'ok');
});
