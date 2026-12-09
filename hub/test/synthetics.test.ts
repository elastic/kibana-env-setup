import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HttpRequest } from '../core/http.ts';
import { afterSyntheticsStatus, fleetServerDown, shortLocationLabel } from '../core/guide.ts';
import { syntheticsStatus } from '../core/synthetics.ts';
import { Runner } from '../core/runner.ts';
import { createService } from '../server/service.ts';
import { CONFIG, okProbes } from './helpers.ts';

const monitor = (configId: string, name: string, type: string, overallStatus: string, locationId = 'loc-1') => ({
  configId,
  monitorQueryId: configId,
  name,
  type,
  overallStatus,
  locations: [{ id: locationId, label: 'Local agent', status: overallStatus }],
});

interface Fake {
  overview?: unknown | number;
  locations?: unknown | number;
  agents?: unknown | number;
  stale?: unknown | number;
}

const goodOverview = {
  upConfigs: {
    'a-loc-1': monitor('a', 'Homepage', 'http', 'up'),
    'b-loc-1': monitor('b', 'PostgreSQL Primary', 'tcp', 'up'),
  },
  downConfigs: { 'c-loc-1': monitor('c', 'DC Gateway', 'icmp', 'down') },
  pendingConfigs: {},
  staleConfigs: {},
  disabledConfigs: { 'd-loc-1': monitor('d', 'Login Flow', 'browser', 'disabled') },
};

const agent = (hostname: string, status: string, policyId = 'pol-1') => ({
  id: `${hostname}-0000-1111`,
  status,
  policy_id: policyId,
  last_checkin: '2026-12-10T10:00:00Z',
  local_metadata: { host: { hostname } },
});

function fakeKibana({
  overview = goodOverview,
  locations = [{ id: 'loc-1', label: 'Local agent', agentPolicyId: 'pol-1' }],
  agents = { items: [agent('synth-agent', 'online'), agent('fleet-server', 'online', 'fleet-server-policy')] },
  stale = { priorRuns: [] },
}: Fake = {}) {
  const calls: Array<{ path: string; search: string; headers?: Record<string, string> }> = [];
  const request: HttpRequest = async (_method, url, options) => {
    const { pathname, search } = new URL(url);
    calls.push({ path: pathname, search, headers: options.headers });
    const answer = (value: unknown) =>
      typeof value === 'number' ? { status: value, body: '{}' } : { status: 200, body: JSON.stringify(value) };
    if (pathname === '/internal/synthetics/overview_status') return answer(overview);
    if (pathname === '/internal/synthetics/overview_status/stale') return answer(stale);
    if (pathname === '/api/synthetics/private_locations') return answer(locations);
    if (pathname === '/api/fleet/agents') return answer(agents);
    return { status: 404, body: '{}' };
  };
  return { request, calls };
}

test('reads monitors with their status, the private location and the agents', async () => {
  const { request, calls } = fakeKibana();
  const status = await syntheticsStatus(CONFIG, { request });

  // A time range is what makes Kibana report stopped monitors as stale.
  const overviewCall = calls.find((c) => c.path === '/internal/synthetics/overview_status');
  assert.match(overviewCall!.search, /dateRangeStart=now-24h&dateRangeEnd=now/);

  assert.deepEqual(status.monitors.map((m) => `${m.name}:${m.status}:${m.type}`), [
    'DC Gateway:down:icmp',
    'Homepage:up:http',
    'Login Flow:disabled:browser',
    'PostgreSQL Primary:up:tcp',
  ]);
  assert.deepEqual(status.counts, { up: 2, down: 1, pending: 0, stale: 0, disabled: 1 });
  assert.deepEqual(status.privateLocations, [
    {
      id: 'loc-1',
      label: 'Local agent',
      monitors: 4,
      counts: { up: 2, down: 1, pending: 0, stale: 0, disabled: 1 },
      lastCheckin: '2026-12-10T10:00:00Z',
      agentsOnline: 1,
      agentsTotal: 1,
    },
  ]);
  assert.deepEqual(status.agents, [
    { name: 'fleet-server', status: 'online', lastCheckin: '2026-12-10T10:00:00Z', location: 'Fleet Server' },
    { name: 'synth-agent', status: 'online', lastCheckin: '2026-12-10T10:00:00Z', location: 'Local agent' },
  ]);
  assert.deepEqual(status.notes, []);
  assert.equal(status.monitors[0].url, `${CONFIG.kibanaUrl}/app/synthetics/monitor/c`);
  // The overview route is internal and needs its header; the others are public.
  assert.equal(calls.find((c) => c.path.startsWith('/internal/'))?.headers?.['x-elastic-internal-origin'], 'Kibana');
});

test('a source that fails becomes a note; the rest is still shown', async () => {
  const { request } = fakeKibana({ overview: 500 });
  const status = await syntheticsStatus(CONFIG, { request });
  assert.deepEqual(status.monitors, []);
  assert.equal(status.agents.length, 2);
  assert.deepEqual(status.notes, ['Could not read the monitors: Kibana answered 500.']);
});

test('without the Fleet agents, location health is unknown rather than zero', async () => {
  const { request } = fakeKibana({ agents: 403 });
  const status = await syntheticsStatus(CONFIG, { request });
  assert.equal(status.privateLocations[0].agentsOnline, null);
  assert.doesNotMatch(afterSyntheticsStatus(status).join(' '), /no online agent/);
});

test('re-run left monitors on an old location: the panel says which and what to do', async () => {
  // What run-data.sh synthetics leaves after a second run: a new location gets the only agent.
  const overview = {
    upConfigs: {
      'a-old': monitor('a', 'Homepage', 'http', 'up', 'loc-old'),
      'b-old': monitor('b', 'PostgreSQL Primary', 'tcp', 'up', 'loc-old'),
    },
    downConfigs: {},
  };
  const { request } = fakeKibana({
    overview,
    locations: [
      { id: 'loc-old', label: 'Default location 6bf2', agentPolicyId: 'pol-old' },
      { id: 'loc-new', label: 'Default location 91c0', agentPolicyId: 'pol-new' },
    ],
    agents: { items: [agent('old-agent', 'offline', 'pol-old'), agent('new-agent', 'online', 'pol-new')] },
  });
  const status = await syntheticsStatus(CONFIG, { request });
  assert.deepEqual(
    status.privateLocations.map((l) => [l.label, l.monitors, l.agentsOnline, l.agentsTotal]),
    [
      ['Default location 6bf2', 2, 0, 1],
      ['Default location 91c0', 0, 1, 1],
    ]
  );
  assert.equal(status.agents.find((a) => a.name === 'old-agent')?.location, 'Default location 6bf2');

  const steps = afterSyntheticsStatus(status).join(' ');
  assert.match(steps, /"Default location 6bf2" has 2 monitors but no online agent \(0 of 1\)/);
  assert.match(steps, /synthetics-minimal probably ran again/);
  assert.match(steps, /moved the agent to "Default location 91c0". Move the monitors there/);
  // Explained by the location message; no confusing "run Fix" for an agent whose container is gone.
  assert.doesNotMatch(steps, /Agent old-agent is offline/);
});

test('an offline Fleet Server record next to an online one is a leftover, not a problem to fix', async () => {
  // run-data.sh recreates the Fleet Server container on every run; Fleet keeps the old record offline.
  const { request } = fakeKibana({
    agents: {
      items: [
        agent('synth-agent', 'online'),
        agent('new-fleet-server', 'online', 'fleet-server-policy'),
        agent('89da06505ebf', 'offline', 'fleet-server-policy'),
      ],
    },
  });
  const steps = afterSyntheticsStatus(await syntheticsStatus(CONFIG, { request })).join(' ');
  assert.doesNotMatch(steps, /89da06505ebf/);
  assert.match(steps, /Everything looks healthy/);
});

test('an unhealthy Fleet Server is reported even while an old record still says online', async () => {
  // Right after a re-run: the new Fleet Server is unhealthy, the replaced one has not timed out yet.
  const { request } = fakeKibana({
    agents: {
      items: [
        agent('synth-agent', 'online'),
        agent('eabd92d03d20', 'online', 'fleet-server-policy'),
        agent('fc23d5ab3f23', 'unhealthy', 'fleet-server-policy'),
      ],
    },
  });
  assert.match(afterSyntheticsStatus(await syntheticsStatus(CONFIG, { request })).join(' '), /Agent fc23d5ab3f23 is unhealthy/);
});

test('long generated location names are shortened to their first id block', () => {
  assert.equal(shortLocationLabel('Default location 6bf26753-22e9-4a43-ac79-ebaf4219a943'), 'Default location 6bf26753');
  assert.equal(shortLocationLabel('Local agent'), 'Local agent');
});

test('a leftover location with no monitors and no agent is pointed out as safe to delete', async () => {
  const { request } = fakeKibana({
    locations: [
      { id: 'loc-1', label: 'Local agent', agentPolicyId: 'pol-1' },
      { id: 'loc-x', label: 'Default location dead', agentPolicyId: 'pol-x' },
    ],
    agents: { items: [agent('synth-agent', 'online'), agent('ghost', 'offline', 'pol-x')] },
  });
  const steps = afterSyntheticsStatus(await syntheticsStatus(CONFIG, { request })).join(' ');
  assert.match(steps, /"Default location dead" has no monitors and no online agent: it is left over/);
});

test('an unreachable Kibana is a note per source, not an exception', async () => {
  const request: HttpRequest = async () => {
    throw new Error('connect ECONNREFUSED');
  };
  const status = await syntheticsStatus(CONFIG, { request });
  assert.equal(status.notes.length, 3);
  assert.match(status.notes[0], /Could not read the monitors: connect ECONNREFUSED/);
});

test('private locations also work when Kibana answers with an items wrapper', async () => {
  const { request } = fakeKibana({ locations: { items: [{ id: 'loc-1', label: 'Wrapped', agentPolicyId: 'pol-1' }] } });
  assert.deepEqual((await syntheticsStatus(CONFIG, { request })).privateLocations.map((l) => l.label), ['Wrapped']);
});

test('next steps: nothing yet, healthy, and an offline agent', async () => {
  const empty = await syntheticsStatus(CONFIG, { request: fakeKibana({ overview: {}, locations: [], agents: { items: [] } }).request });
  assert.match(afterSyntheticsStatus(empty)[0], /Run synthetics-minimal/);

  const healthy = await syntheticsStatus(CONFIG, { request: fakeKibana().request });
  assert.match(afterSyntheticsStatus(healthy).join(' '), /Everything looks healthy/);

  // agent-offline: the one location loses its only agent, and there is no other location to move to.
  const offline = await syntheticsStatus(CONFIG, {
    request: fakeKibana({ agents: { items: [agent('synth-agent', 'offline')] } }).request,
  });
  const steps = afterSyntheticsStatus(offline).join(' ');
  assert.match(steps, /"Local agent" has 4 monitors but no online agent/);
  assert.match(steps, /fix the "Agent offline" scenario \(id agent-offline\)/);
  assert.doesNotMatch(steps, /Everything looks healthy/);

  // An offline Fleet Server is named as such, not as an anonymous agent.
  const fleetDown = await syntheticsStatus(CONFIG, {
    request: fakeKibana({ agents: { items: [agent('synth-agent', 'online'), agent('fleet-server', 'offline', 'fleet-server-policy')] } }).request,
  });
  assert.match(afterSyntheticsStatus(fleetDown).join(' '), /Fleet Server is offline/);
});

test('the service adds the worktree and next steps', async () => {
  const service = createService({
    runner: new Runner(),
    resolveWorktree: () => CONFIG,
    listWorktrees: () => [CONFIG],
    probes: okProbes,
    resourceDeps: { request: fakeKibana().request },
  });
  const result = await service.syntheticsStatus();
  assert.equal(result.worktree, CONFIG.name);
  assert.equal(result.monitors.length, 4);
  assert.ok(result.nextSteps.length > 0);
});

test('pending monitors whose last run is too old count as stale, like on the Synthetics page', async () => {
  const old = new Date(Date.now() - 60 * 60_000).toISOString(); // 1 h ago, schedule 3 min → stale
  const recent = new Date(Date.now() - 5 * 60_000).toISOString(); // 5 min ago → still pending
  const pendingMonitor = (id: string, name: string) => ({ ...monitor(id, name, 'http', 'pending'), schedule: '3' });
  const overview = {
    ...goodOverview,
    upConfigs: {},
    pendingConfigs: { 'a-loc-1': pendingMonitor('a', 'Homepage'), 'b-loc-1': pendingMonitor('b', 'PostgreSQL Primary') },
  };
  const stale = {
    priorRuns: [
      { monitorQueryId: 'a', locationId: 'loc-1', timestamp: old, status: 'up' },
      { monitorQueryId: 'b', locationId: 'loc-1', timestamp: recent, status: 'up' },
    ],
  };
  const status = await syntheticsStatus(CONFIG, { request: fakeKibana({ overview, stale }).request });
  assert.deepEqual(status.counts, { up: 0, down: 1, pending: 1, stale: 1, disabled: 1 });

  // Older Kibana without the route: keep "pending", no error note.
  const older = await syntheticsStatus(CONFIG, { request: fakeKibana({ overview, stale: 404 }).request });
  assert.equal(older.counts.pending, 2);
  assert.deepEqual(older.notes, []);
});

test('Fleet Server down: next steps lead with Fleet Server instead of blaming the location or the agent', async () => {
  const status = await syntheticsStatus(CONFIG, {
    request: fakeKibana({
      agents: { items: [agent('synth-agent', 'offline'), agent('fleet-server', 'offline', 'fleet-server-policy')] },
    }).request,
  });
  assert.equal(fleetServerDown(status), true);
  const steps = afterSyntheticsStatus(status);
  assert.equal(steps.length, 1);
  assert.match(steps[0], /Fleet Server is offline/);
  assert.match(steps[0], /id fleet-degraded/);

  const healthy = await syntheticsStatus(CONFIG, { request: fakeKibana().request });
  assert.equal(fleetServerDown(healthy), false);
});
