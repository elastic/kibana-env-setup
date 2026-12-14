import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSet } from '../core/catalog.ts';
import type { HttpGet, HttpRequest } from '../core/http.ts';
import {
  burnRateRuleBody,
  cleanupResources,
  createResources,
  provisionForJob,
  resetData,
  resourcesStatus,
} from '../core/resources.ts';
import type { Job } from '../core/types.ts';
import { CONFIG } from './helpers.ts';

/** In-memory stand-in for the SLO and alerting APIs. */
function fakeKibana() {
  const slos: Array<{ id: string; name: string; tags: string[] }> = [];
  const rules: Array<{ id: string; name: string; tags: string[]; params: { sloId: string } }> = [];
  const calls: string[] = [];
  const indices = [
    'kbn-data-forge-fake_stack.admin_console-2026-12-01',
    'kbn-data-forge-fake_stack.nginx_proxy-2026-12-01',
  ];
  let n = 0;
  const ok = (body: unknown, status = 200) => ({ status, body: JSON.stringify(body) });

  const request: HttpRequest = async (method, url, _options, body: any) => {
    const { pathname, searchParams } = new URL(url);
    calls.push(`${method} ${pathname}`);
    if (method === 'GET' && pathname === '/api/observability/slos/_definitions') {
      const tag = searchParams.get('tags')!;
      return ok({ results: slos.filter((s) => s.tags.includes(tag)) });
    }
    if (method === 'POST' && pathname === '/api/observability/slos') {
      const slo = { id: `slo-${++n}`, name: body.name, tags: body.tags };
      slos.push(slo);
      return ok({ id: slo.id });
    }
    if (method === 'GET' && pathname === '/api/alerting/rules/_find') {
      const tag = searchParams.get('filter')!.match(/"(.+)"/)![1];
      return ok({ data: rules.filter((r) => r.tags.includes(tag)) });
    }
    if (method === 'POST' && pathname === '/api/alerting/rule') {
      const rule = { id: `rule-${++n}`, name: body.name, tags: body.tags, params: body.params };
      rules.push(rule);
      return ok({ id: rule.id });
    }
    if (method === 'GET' && /^\/api\/observability\/slos\/slo-\d+$/.test(pathname)) {
      return ok({ id: pathname.split('/').pop(), summary: { status: 'VIOLATED', sliValue: 0.12, errorBudget: { remaining: -87 } } });
    }
    if (method === 'GET' && pathname.startsWith('/_cat/indices/')) {
      return ok(indices.map((index) => ({ index })));
    }
    if (method === 'DELETE' && pathname.startsWith('/kbn-data-forge')) {
      const name = decodeURIComponent(pathname.slice(1));
      indices.splice(indices.indexOf(name), 1);
      return ok({ acknowledged: true });
    }
    if (method === 'DELETE') {
      const id = decodeURIComponent(pathname.split('/').pop()!);
      for (const list of [slos, rules] as Array<Array<{ id: string }>>) {
        const i = list.findIndex((x) => x.id === id);
        if (i >= 0) list.splice(i, 1);
      }
      return { status: 204, body: '' };
    }
    return ok({ message: 'not found' }, 404);
  };
  return { slos, rules, calls, indices, request };
}

test('burn-rate rule body matches what Kibana\'s SLO page sends for a 7d SLO', () => {
  const spec = getSet('slo-burning').resources!.slo;
  const body = burnRateRuleBody('abc', spec, ['data-hub']);
  assert.equal(body.rule_type_id, 'slo.rules.burnRate');
  assert.equal(body.consumer, 'slo');
  assert.deepEqual(body.schedule, { interval: '1m' });
  assert.deepEqual(
    body.params.windows.map((w) => [w.burnRateThreshold, w.maxBurnRateThreshold, w.actionGroup]),
    [
      [3.36, 168, 'slo.burnRate.alert'],
      [1.4, 28, 'slo.burnRate.high'],
      [0.7, 7, 'slo.burnRate.medium'],
      [0.234, 2, 'slo.burnRate.low'],
    ]
  );
});

test('slo-burning creates an SLO and a rule, tagged, with links', async () => {
  const kibana = fakeKibana();
  const items = await createResources(getSet('slo-burning'), CONFIG, { request: kibana.request });
  assert.deepEqual(items.map((i) => [i.kind, i.reused]), [['slo', false], ['rule', false]]);
  assert.deepEqual(kibana.slos[0].tags, ['data-hub', 'data-hub-slo-burning']);
  assert.equal(kibana.rules[0].params.sloId, kibana.slos[0].id);
  assert.equal(items[0].url, `http://localhost:5601/app/slos/${kibana.slos[0].id}`);
  assert.equal(items[1].url, `http://localhost:5601/app/rules/rule/${kibana.rules[0].id}`);
});

test('a second run reuses the objects instead of duplicating them', async () => {
  const kibana = fakeKibana();
  await createResources(getSet('slo-burning'), CONFIG, { request: kibana.request });
  const again = await createResources(getSet('slo-burning'), CONFIG, { request: kibana.request });
  assert.equal(kibana.slos.length, 1);
  assert.equal(kibana.rules.length, 1);
  assert.deepEqual(again.map((i) => i.reused), [true, true]);
});

test('slo-healthy creates an SLO but no rule', async () => {
  const kibana = fakeKibana();
  const items = await createResources(getSet('slo-healthy'), CONFIG, { request: kibana.request });
  assert.deepEqual(items.map((i) => i.kind), ['slo']);
  assert.equal(kibana.rules.length, 0);
});

test('provisioning waits for the first documents, then creates', async () => {
  const kibana = fakeKibana();
  let counts = [0, 0, 42];
  const get: HttpGet = async () => ({ status: 200, body: JSON.stringify({ count: counts.shift() ?? 42 }) });
  const job = { status: 'running', phase: 'ingesting', log: [] } as unknown as Job;
  await provisionForJob(job, getSet('slo-burning'), CONFIG, { request: kibana.request, get, pollMs: 1 });
  assert.equal(job.resources?.status, 'created');
  assert.equal(job.resources?.items.length, 2);
  assert.equal(counts.length, 0, 'should have polled until data arrived');
});

test('provisioning reports a Kibana error instead of throwing', async () => {
  const request: HttpRequest = async (method) =>
    method === 'GET'
      ? { status: 200, body: JSON.stringify({ results: [] }) }
      : { status: 400, body: JSON.stringify({ message: 'Invalid index pattern' }) };
  const get: HttpGet = async () => ({ status: 200, body: '{"count":1}' });
  const job = { status: 'running', phase: 'ingesting', log: [] } as unknown as Job;
  await provisionForJob(job, getSet('slo-burning'), CONFIG, { request, get, pollMs: 1 });
  assert.equal(job.resources?.status, 'failed');
  assert.match(job.resources?.error ?? '', /Creating the SLO failed \(HTTP 400\): Invalid index pattern/);
});

test('provisioning gives up when no data arrives', async () => {
  const get: HttpGet = async () => ({ status: 200, body: '{"count":0}' });
  const job = { status: 'running', phase: 'ingesting', log: [] } as unknown as Job;
  await provisionForJob(job, getSet('slo-burning'), CONFIG, {
    request: fakeKibana().request,
    get,
    pollMs: 1,
    waitForDataMs: 20,
  });
  assert.equal(job.resources?.status, 'failed');
  assert.match(job.resources?.error ?? '', /No documents/);
});

test('each SLO only counts its own scenario, so healthy and burning do not mix', () => {
  assert.equal(getSet('slo-healthy').resources!.slo.indicator.params.filter, 'labels.scenario : "good"');
  assert.equal(getSet('slo-burning').resources!.slo.indicator.params.filter, 'labels.scenario : "bad"');
});

test('resources_status reads SLO summaries and active alerts', async () => {
  const kibana = fakeKibana();
  await createResources(getSet('slo-burning'), CONFIG, { request: kibana.request });
  kibana.rules[0] = { ...kibana.rules[0], last_run: { outcome: 'succeeded', alerts_count: { active: 1 } } } as any;
  const status = await resourcesStatus(CONFIG, { request: kibana.request });
  assert.equal(status.slos[0].status, 'VIOLATED');
  assert.equal(status.slos[0].sliValue, 0.12);
  assert.equal(status.rules[0].activeAlerts, 1);
  assert.equal(status.rules[0].sloId, kibana.slos[0].id);
  assert.equal(status.slos[0].setId, 'slo-burning', 'agents need the set id, not only the SLO id');
  assert.equal(status.rules[0].setId, 'slo-burning');
});

test('resources_status reports how old the set\'s newest event is, per SLO', async () => {
  const kibana = fakeKibana();
  await createResources(getSet('slo-burning'), CONFIG, { request: kibana.request });
  const now = Date.parse('2026-12-15T10:00:00Z');
  const queries: unknown[] = [];
  const request: HttpRequest = async (method, url, options, body) => {
    if (method === 'POST' && new URL(url).pathname.endsWith('/_search')) {
      queries.push({ path: decodeURIComponent(new URL(url).pathname), body });
      return { status: 200, body: JSON.stringify({ aggregations: { latest: { value: now - 3 * 3600_000 } } }) };
    }
    return kibana.request(method, url, options, body);
  };
  const status = await resourcesStatus(CONFIG, { request, now: () => now });
  assert.equal(status.slos[0].dataAgeMinutes, 180);
  assert.equal(status.slos[0].lastEventAt, '2026-12-15T07:00:00.000Z');
  assert.deepEqual(queries, [
    {
      path: '/kbn-data-forge*/_search',
      body: { size: 0, query: { match: { 'labels.scenario': 'bad' } }, aggs: { latest: { max: { field: '@timestamp' } } } },
    },
  ]);
});

test('resources_status leaves the data age empty when ES can\'t say', async () => {
  const kibana = fakeKibana();
  await createResources(getSet('slo-burning'), CONFIG, { request: kibana.request });
  const status = await resourcesStatus(CONFIG, { request: kibana.request });
  assert.equal(status.slos[0].dataAgeMinutes, null, 'the fake answers 404 to _search');
});

test('reset without confirm only previews: nothing is deleted', async () => {
  const kibana = fakeKibana();
  const result = await resetData(getSet('slo-burning'), CONFIG, [], { request: kibana.request });
  assert.equal(result.deleted, false);
  assert.equal(result.indices.length, 2);
  assert.deepEqual(result.deletedIndices, []);
  assert.deepEqual(result.affectedSets, ['slo-burning', 'slo-healthy']);
  assert.equal(kibana.indices.length, 2, 'indices are still there');
  assert.ok(!kibana.calls.some((c) => c.startsWith('DELETE')), 'no DELETE was sent');
});

test('reset deletes the set\'s indices by exact name and names the sets that share them', async () => {
  const kibana = fakeKibana();
  const result = await resetData(getSet('slo-healthy'), CONFIG, [], { request: kibana.request, confirm: true });
  assert.equal(result.deleted, true);
  assert.deepEqual(result.deletedIndices, [
    'kbn-data-forge-fake_stack.admin_console-2026-12-01',
    'kbn-data-forge-fake_stack.nginx_proxy-2026-12-01',
  ]);
  assert.deepEqual(result.affectedSets, ['slo-healthy', 'slo-burning']);
  assert.equal(kibana.indices.length, 0);
});

test('reset refuses while a job still writes to the indices', async () => {
  const running = { id: 'job-3', setId: 'slo-burning', worktree: CONFIG.name, status: 'running' } as Job;
  await assert.rejects(
    resetData(getSet('slo-healthy'), CONFIG, [running], { request: fakeKibana().request }),
    /Stop job-3 \(slo-burning\) first/
  );
});

test('reset is refused for sets without a reset definition', async () => {
  await assert.rejects(resetData(getSet('apm-simple'), CONFIG, [], { request: fakeKibana().request }), /not supported/);
});

test('cleanup deletes rules before SLOs and only hub-tagged objects', async () => {
  const kibana = fakeKibana();
  await createResources(getSet('slo-burning'), CONFIG, { request: kibana.request });
  kibana.slos.push({ id: 'mine', name: 'hand-made', tags: ['team'] });
  kibana.calls.length = 0;

  const result = await cleanupResources(CONFIG, undefined, { request: kibana.request });
  assert.deepEqual(result.deletedRules, ['fake_stack availability (slo-burning) Burn Rate rule']);
  assert.deepEqual(result.deletedSlos, ['fake_stack availability (slo-burning)']);
  assert.deepEqual(kibana.slos.map((s) => s.id), ['mine']);
  const deletes = kibana.calls.filter((c) => c.startsWith('DELETE'));
  assert.match(deletes[0], /alerting\/rule/);
  assert.match(deletes[1], /observability\/slos/);
});
