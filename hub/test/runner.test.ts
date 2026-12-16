import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Runner } from '../core/runner.ts';
import { checkPrerequisites } from '../core/prereqs.ts';
import { CONFIG, fakeSet, okProbes, shellCommand, waitFor } from './helpers.ts';

test('finite steps run in order and succeed', async () => {
  const runner = new Runner({ commandFor: shellCommand });
  const job = runner.start(fakeSet([['echo one', false], ['echo two', false]]), CONFIG);
  await waitFor(job, (j) => j.status !== 'running');
  assert.equal(job.status, 'succeeded');
  assert.deepEqual(job.log, ['one', 'two']);
  assert.equal(job.currentStep, 2);
});

test('a failing step stops the set and reports the exit code', async () => {
  const runner = new Runner({ commandFor: shellCommand });
  const job = runner.start(fakeSet([['echo boom; exit 3', false], ['echo never', false]]), CONFIG);
  await waitFor(job, (j) => j.status !== 'running');
  assert.equal(job.status, 'failed');
  assert.equal(job.exitCode, 3);
  assert.ok(!job.log.includes('never'));
});

test('a long-running step keeps ingesting until stopped, child included', async () => {
  const runner = new Runner({ commandFor: shellCommand });
  const job = runner.start(fakeSet([['echo setup', false], ['echo live; sleep 30', true]]), CONFIG);
  await waitFor(job, (j) => j.phase === 'ingesting' && j.log.includes('live'));
  assert.equal(job.status, 'running');

  const child = runner.children.get(job.id);
  assert.ok(child?.pid);
  runner.stop(job.id);
  assert.equal(job.status, 'stopped');
  await waitFor(job, () => !runner.children.has(job.id));
  assert.throws(() => process.kill(child.pid!, 0), 'child process should be gone');
});

test('a finite step that hangs is killed by the timeout', async () => {
  const runner = new Runner({ commandFor: shellCommand, stepTimeoutMs: 300 });
  const job = runner.start(fakeSet([['sleep 30', false]]), CONFIG);
  await waitFor(job, (j) => j.status !== 'running');
  assert.equal(job.status, 'failed');
  assert.match(job.error ?? '', /timed out/);
});

test('starting the same set twice in one worktree returns the running job', () => {
  const runner = new Runner({ commandFor: shellCommand });
  const set = fakeSet([['sleep 30', true]]);
  const first = runner.start(set, CONFIG);
  assert.equal(runner.start(set, CONFIG).id, first.id);
  runner.stopAll();
});

test('npm_* variables from `npm start` do not reach the step', async () => {
  process.env.npm_config_prefix = '/fake/prefix';
  process.env.HUB_TEST_KEEP = 'kept';
  try {
    const runner = new Runner({ commandFor: shellCommand });
    const job = runner.start(
      fakeSet([['echo "prefix=${npm_config_prefix:-unset} keep=$HUB_TEST_KEEP"', false]]),
      CONFIG
    );
    await waitFor(job, (j) => j.status !== 'running');
    assert.deepEqual(job.log, ['prefix=unset keep=kept']);
  } finally {
    delete process.env.npm_config_prefix;
    delete process.env.HUB_TEST_KEEP;
  }
});

test('the ES password is masked in the log', async () => {
  const runner = new Runner({ commandFor: shellCommand });
  const job = runner.start(fakeSet([['echo "user elastic:topsecret"', false]]), CONFIG);
  await waitFor(job, (j) => j.status !== 'running');
  assert.deepEqual(job.log, ['user elastic:***']);
});

test('prerequisites: serverless worktree fails the stateful check', async () => {
  const set = fakeSet([['true', false]], ['kibana', 'stateful']);
  const ok = await checkPrerequisites(set, CONFIG, okProbes);
  assert.equal(ok.ready, true);

  const report = await checkPrerequisites(set, { ...CONFIG, isServerless: true }, okProbes);
  assert.equal(report.ready, false);
  assert.equal(report.checks.find((c) => c.requirement === 'stateful')?.ok, false);
});
