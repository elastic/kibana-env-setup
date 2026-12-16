import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSet } from '../core/catalog.ts';
import { afterListWorktrees, afterRecommend, afterResourcesStatus, forJob } from '../core/guide.ts';
import { formatAge, staleSets } from '../core/freshness.ts';
import { shutdownNotice } from '../core/runner.ts';
import type { Job } from '../core/types.ts';

test('stopped data: next steps name the set, the age and the fix; fresh data says nothing', () => {
  const slo = (dataAgeMinutes: number | null) => ({ name: 'x (slo-burning)', status: 'VIOLATED', setId: 'slo-burning', dataAgeMinutes });
  const [first] = afterResourcesStatus([slo(180)], 1);
  assert.match(first, /^No new slo-burning data for 3 h: .*hub restart.*burn-rate alert recovers.*Run slo-burning again/);
  assert.ok(!afterResourcesStatus([slo(2)], 1).some((s) => s.startsWith('No new')));
  assert.ok(!afterResourcesStatus([slo(null)], 1).some((s) => s.startsWith('No new')), 'unknown age is not stale');
});

test('data age: formatting and the 5 minute line', () => {
  assert.deepEqual([formatAge(4), formatAge(59), formatAge(180), formatAge(47 * 60), formatAge(72 * 60)], ['4 min', '59 min', '3 h', '47 h', '3 days']);
  assert.deepEqual(
    staleSets([
      { setId: 'slo-healthy', dataAgeMinutes: 4 },
      { setId: 'slo-burning', dataAgeMinutes: 5 },
      { setId: null, dataAgeMinutes: 500 },
    ]),
    [{ setId: 'slo-burning', ageMinutes: 5 }]
  );
});

test('Ctrl-C names the running jobs whose data stops', () => {
  const j = (setId: string, status: Job['status']) => ({ setId, status }) as Job;
  assert.equal(shutdownNotice([j('slo-burning', 'stopped')]), null);
  assert.equal(
    shutdownNotice([j('slo-healthy', 'running')]),
    'Stopping 1 running job (slo-healthy): the data it writes stops. Run it again after the restart.'
  );
  assert.equal(
    shutdownNotice([j('slo-burning', 'running'), j('slo-healthy', 'running'), j('apm-simple', 'succeeded')]),
    'Stopping 2 running jobs (slo-burning, slo-healthy): the data they write stops. Run them again after the restart.'
  );
});

const job = (overrides: Partial<Job>): Job => ({
  id: 'job-1',
  setId: 'slo-burning',
  worktree: 'wt',
  status: 'running',
  phase: 'ingesting',
  currentStep: 1,
  totalSteps: 1,
  stepDescription: 'Ingest',
  startedAt: '',
  log: [],
  ...overrides,
});
const burning = getSet('slo-burning');

test('no Kibana running: tells you how to start one', () => {
  assert.match(afterListWorktrees([], 3)[0], /No Kibana is running/);
});

test('no recommendation: says so instead of guessing', () => {
  assert.match(afterRecommend([])[0], /No starter set fits/);
});

test('waiting for resources: check again shortly', () => {
  const steps = forJob(job({ resources: { status: 'waiting', items: [] } }), burning);
  assert.match(steps[0], /Data is flowing\. An SLO and a burn-rate rule will be created/);
});

test('resources created: the set\'s try-next list, then how to stop', () => {
  const steps = forJob(job({ resources: { status: 'created', items: [] } }), burning);
  assert.match(steps[0], /Violated/);
  assert.match(steps.at(-1)!, /stop the job/);
});

test('resources failed: explains, data is still fine', () => {
  const steps = forJob(job({ resources: { status: 'failed', items: [], error: 'HTTP 403' } }), burning);
  assert.match(steps[0], /failed: HTTP 403/);
});

test('stopped job with resources: points to cleanup', () => {
  const items = [{ kind: 'slo' as const, id: 'x', name: 'n', url: 'u', reused: false }];
  const steps = forJob(job({ status: 'stopped', resources: { status: 'created', items } }), burning);
  assert.ok(steps.some((s) => /Clean up the hub resources/.test(s)));
});

test('failed job: shows the error', () => {
  assert.match(forJob(job({ status: 'failed', error: 'exit 127' }), burning)[0], /exit 127/);
});
