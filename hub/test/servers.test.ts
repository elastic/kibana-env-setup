import { test } from 'node:test';
import assert from 'node:assert/strict';
import Path from 'node:path';
import { Runner, runDataCommand } from '../core/runner.ts';
import type { CommandFor } from '../core/runner.ts';
import { serversAsSet } from '../core/servers.ts';
import { createService } from '../server/service.ts';
import { CONFIG, okProbes, waitFor } from './helpers.ts';

const SERVERLESS = { ...CONFIG, isServerless: true };

/** Echoes the dev-start.sh arguments instead of touching tmux. */
const echoCommand: CommandFor = (step) => ({
  cmd: 'sh',
  args: ['-c', `echo ran ${step.program ?? 'run-data'} ${step.args.join(' ')}`],
  cwd: process.cwd(),
});

function makeService(config = CONFIG, probes = okProbes, commandFor: CommandFor = echoCommand) {
  const runner = new Runner({ commandFor });
  const service = createService({ runner, resolveWorktree: () => config, listWorktrees: () => [config], probes });
  return { runner, service };
}

test('start and stop run fixed dev-start arguments with the worktree folder, never a caller command', () => {
  const start = serversAsSet('start', CONFIG).steps[0];
  assert.equal(start.program, 'dev-start');
  assert.deepEqual(start.args, ['restart', CONFIG.path, '--no-attach']);
  assert.deepEqual(serversAsSet('stop', CONFIG).steps[0].args, ['stop', CONFIG.path]);
});

test('a dev-start step runs dev-start.sh from the clone; other steps still run run-data.sh in the worktree', () => {
  const dev = runDataCommand({ description: 'x', args: ['stop', '/w'], program: 'dev-start', longRunning: false }, CONFIG);
  assert.equal(dev.cmd, 'zsh');
  assert.equal(Path.basename(dev.args[0]), 'dev-start.sh');
  assert.equal(Path.basename(dev.cwd), Path.basename(Path.resolve(import.meta.dirname, '..', '..')));

  const data = runDataCommand({ description: 'x', args: ['slo', 'good'], longRunning: false }, CONFIG);
  assert.equal(Path.basename(data.args[0]), 'run-data.sh');
  assert.equal(data.cwd, CONFIG.path);
});

test('start runs a job that passes the worktree folder, and the job can be listed', async () => {
  const { runner, service } = makeService();
  const result = await service.serversAction('start', CONFIG.name);
  assert.equal(result.started, true);
  const job = runner.list()[0];
  await waitFor(job, (j) => j.status !== 'running');
  assert.equal(job.status, 'succeeded');
  assert.match(job.log.join('\n'), new RegExp(`ran dev-start restart ${CONFIG.path.replace(/[/\\.]/g, '\\$&')} --no-attach`));
  // The Jobs list shows every job: a servers job must not break it.
  const view = service.getJob(job.id);
  assert.match(view.nextSteps.join(' '), /Done/);
  assert.ok(service.listJobs(20).some((j) => j.id === job.id));
});

test('stop runs a job too', async () => {
  const { runner, service } = makeService();
  assert.equal((await service.serversAction('stop', CONFIG.name)).started, true);
  const job = runner.list()[0];
  await waitFor(job, (j) => j.status !== 'running');
  assert.match(job.log.join('\n'), /ran dev-start stop /);
});

test('start on serverless says so when Docker is down, and starts nothing', async () => {
  const probes = { ...okProbes, docker: async () => ({ ok: false, detail: 'down' }) };
  const { runner, service } = makeService(SERVERLESS, probes);
  const result = await service.serversAction('start', SERVERLESS.name);
  assert.equal(result.started, false);
  assert.match(result.nextSteps.join(' '), /Docker is not running/);
  assert.equal(runner.list().length, 0);
});

test('stop is not blocked by Docker being down', async () => {
  const probes = { ...okProbes, docker: async () => ({ ok: false, detail: 'down' }) };
  const { service } = makeService(SERVERLESS, probes);
  assert.equal((await service.serversAction('stop', SERVERLESS.name)).started, true);
});

test('a second start or stop while one runs is refused', async () => {
  const slow: CommandFor = () => ({ cmd: 'sh', args: ['-c', 'sleep 5'], cwd: process.cwd() });
  const { runner, service } = makeService(CONFIG, okProbes, slow);
  await service.serversAction('start', CONFIG.name);
  await assert.rejects(() => service.serversAction('stop', CONFIG.name), /still running/);
  runner.stopAll();
});

test('a running start or stop cannot be cancelled, so it never ends half done', async () => {
  const slow: CommandFor = () => ({ cmd: 'sh', args: ['-c', 'sleep 5'], cwd: process.cwd() });
  const { runner, service } = makeService(CONFIG, okProbes, slow);
  await service.serversAction('stop', CONFIG.name);
  const job = runner.list()[0];
  assert.throws(() => service.stopJob(job.id), /cannot be cancelled/);
  assert.equal(job.status, 'running');
  runner.stopAll();
});

test('the worktree list says whether ES answers, and about Docker for serverless worktrees only', async () => {
  const probes = { ...okProbes, es: async () => ({ ok: false, detail: 'down' }), docker: async () => ({ ok: false, detail: 'down' }) };

  const stateful = (await makeService(CONFIG, probes).service.listWorktrees()).worktrees[0] as Record<string, unknown>;
  assert.equal(stateful.esUp, false);
  assert.equal('dockerUp' in stateful, false);

  const serverless = (await makeService(SERVERLESS, probes).service.listWorktrees()).worktrees[0] as Record<string, unknown>;
  assert.equal(serverless.dockerUp, false);
});

test('without an ES probe the list simply leaves esUp out', async () => {
  const { service } = makeService();
  const wt = (await service.listWorktrees()).worktrees[0] as Record<string, unknown>;
  assert.equal('esUp' in wt, false);
});
