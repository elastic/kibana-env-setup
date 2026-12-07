import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSet } from '../core/catalog.ts';
import { afterListWorktrees, afterRecommend, forJob } from '../core/guide.ts';
import type { Job } from '../core/types.ts';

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
