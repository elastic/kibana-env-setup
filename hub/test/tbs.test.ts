import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HttpRequest } from '../core/http.ts';
import { afterTbsStatus } from '../core/guide.ts';
import { tbsStatus } from '../core/tbs.ts';
import { Runner } from '../core/runner.ts';
import { createService } from '../server/service.ts';
import { CONFIG, okProbes } from './helpers.ts';

const policies = [
  { name: 'errors', type: 'status_code' },
  { name: 'slow', type: 'latency' },
  { name: 'rest', type: 'probabilistic' },
];

const saved = (extra: Record<string, unknown> = {}) => ({
  saved: true,
  enabled: true,
  processor: 'tail_sampling',
  config: { policies },
  hash: 'abc',
  policyState: 'synced',
  version: 'WzEsMV0=',
  updatedBy: 'elastic',
  updatedAt: '2026-12-14T10:00:00.000Z',
  ...extra,
});

function fakeKibana(answer: unknown | number | Error) {
  const calls: Array<{ method: string; url: string; headers?: Record<string, string> }> = [];
  const request: HttpRequest = async (method, url, options) => {
    calls.push({ method, url, headers: options.headers });
    if (answer instanceof Error) throw answer;
    if (typeof answer === 'number') return { status: answer, body: '{}' };
    return { status: 200, body: JSON.stringify(answer) };
  };
  return { request, calls };
}

test('reads the saved config from the internal route with the internal-origin header', async () => {
  const kibana = fakeKibana(saved());
  const status = await tbsStatus(CONFIG, { request: kibana.request });
  assert.equal(kibana.calls[0].method, 'GET');
  assert.equal(kibana.calls[0].url, `${CONFIG.kibanaUrl}/internal/tail_sampling`);
  assert.equal(kibana.calls[0].headers?.['x-elastic-internal-origin'], 'Kibana');
  assert.deepEqual(status, {
    available: true,
    saved: true,
    enabled: true,
    policies: 3,
    policyState: 'synced',
    updatedAt: '2026-12-14T10:00:00.000Z',
    updatedBy: 'elastic',
    notes: [],
  });
});

test('a 404 means not available: no routes in this Kibana, or the flag is off', async () => {
  const status = await tbsStatus(CONFIG, { request: fakeKibana(404).request });
  assert.equal(status.available, false);
  assert.deepEqual(status.notes, []);
  assert.match(afterTbsStatus(status)[0], /managedTailSamplingEnabled/);
});

test('nothing saved yet points to apm-tbs-basic', async () => {
  const status = await tbsStatus(CONFIG, {
    request: fakeKibana({ saved: false, enabled: false, config: { policies: [] }, hash: null }).request,
  });
  assert.equal(status.available, true);
  assert.equal(status.saved, false);
  assert.match(afterTbsStatus(status)[0], /Run apm-tbs-basic/);
});

test('a saved but disabled config says sampling is off', async () => {
  const status = await tbsStatus(CONFIG, { request: fakeKibana(saved({ enabled: false })).request });
  assert.equal(status.enabled, false);
  assert.match(afterTbsStatus(status)[0], /sampling is off/);
});

test('a failed control API call names the scenario and its id', async () => {
  const status = await tbsStatus(CONFIG, { request: fakeKibana(saved({ policyState: 'failed' })).request });
  assert.equal(status.policyState, 'failed');
  const steps = afterTbsStatus(status).join(' ');
  assert.match(steps, /"Control API failed" scenario \(id control-api-failed\)/);
  assert.match(steps, /apply failed/);
});

test('synced says the control API accepted it, not that it runs', async () => {
  const steps = afterTbsStatus(await tbsStatus(CONFIG, { request: fakeKibana(saved()).request })).join(' ');
  assert.match(steps, /accepted/);
  assert.doesNotMatch(steps, /running|applied to the collectors/);
});

test('other errors become a note instead of an exception', async () => {
  const http500 = await tbsStatus(CONFIG, { request: fakeKibana(500).request });
  assert.equal(http500.available, true);
  assert.match(http500.notes[0], /Kibana answered 500/);

  const down = await tbsStatus(CONFIG, { request: fakeKibana(new Error('connect ECONNREFUSED')).request });
  assert.match(down.notes[0], /ECONNREFUSED/);
  assert.match(afterTbsStatus(down).join(' '), /Check that Kibana is running/);
});

test('the service adds the worktree and next steps', async () => {
  const service = createService({
    runner: new Runner(),
    resolveWorktree: () => CONFIG,
    listWorktrees: () => [CONFIG],
    probes: okProbes,
    resourceDeps: { request: fakeKibana(saved({ policyState: 'pending' })).request },
  });
  const result = await service.tbsStatus();
  assert.equal(result.worktree, CONFIG.name);
  assert.equal(result.policyState, 'pending');
  assert.match(result.nextSteps[0], /waiting for the control API/);
});
