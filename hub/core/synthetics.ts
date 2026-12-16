import { httpRequest } from './http.ts';
import type { HttpRequest } from './http.ts';
import type { WorktreeConfig } from './types.ts';

/**
 * What Synthetics looks like in a worktree right now, in one read: the monitors and whether they
 * are up, the private locations, and the Fleet agents behind them. Like resourcesStatus for SLOs,
 * so you never have to open three Kibana pages (or guess) to see what a scenario did.
 *
 * Monitor status comes from the overview route the Synthetics page itself uses. It is an internal
 * route that can change between Kibana versions, so each source is read on its own and a failure
 * becomes a note instead of an error: you still see what could be read.
 */

export type MonitorStatus = 'up' | 'down' | 'pending' | 'stale' | 'disabled';

export interface MonitorInfo {
  name: string;
  type: string;
  status: MonitorStatus;
  locations: string[];
  url: string;
}

export interface AgentInfo {
  name: string;
  /** Fleet's word: online, offline, unhealthy, updating, inactive ... */
  status: string;
  lastCheckin: string | null;
  /** Label of the private location whose agent policy this agent is in, or "Fleet Server". */
  location: string | null;
}

/**
 * A private location runs its monitors on the agents of one agent policy. Matching the two shows
 * what neither Kibana page shows alone: a location whose monitors have no online agent left.
 */
export interface LocationInfo {
  id: string;
  label: string;
  monitors: number;
  /** Monitor status on this location. */
  counts: Record<MonitorStatus, number>;
  /** Most recent check-in among the location's agents, to say since when it is down. */
  lastCheckin: string | null;
  /** null when the Fleet agents could not be read. */
  agentsOnline: number | null;
  agentsTotal: number | null;
}

export interface SyntheticsStatus {
  monitors: MonitorInfo[];
  counts: Record<MonitorStatus, number>;
  privateLocations: LocationInfo[];
  agents: AgentInfo[];
  /** What could not be read, and why. */
  notes: string[];
}

export interface SyntheticsDeps {
  request?: HttpRequest;
}

const BUCKETS: Array<[string, MonitorStatus]> = [
  ['downConfigs', 'down'],
  ['upConfigs', 'up'],
  ['pendingConfigs', 'pending'],
  ['staleConfigs', 'stale'],
  ['disabledConfigs', 'disabled'],
];

const API_VERSION = { 'elastic-api-version': '2023-10-31' };
const INTERNAL = { ...API_VERSION, 'x-elastic-internal-origin': 'Kibana' };
const WINDOW = 'dateRangeStart=now-24h&dateRangeEnd=now';

// Kibana's Synthetics page does a second step for "pending" monitors (no run inside the window):
// it asks for their last run before the window and shows them as stale when that run is older than
// max(2 × schedule, 15 min). We do the same so the hub's counts match Kibana's. Older Kibana versions
// don't have this route; then we keep "pending".
const STALE_FLOOR_MINUTES = 15;

export function isRunStale(timestamp: string | undefined, scheduleMinutes: number, now = Date.now()): boolean {
  if (!timestamp) return false;
  const threshold = Math.max(scheduleMinutes * 2, STALE_FLOOR_MINUTES);
  return (now - Date.parse(timestamp)) / 60_000 > threshold;
}

async function promoteStalePending(config: WorktreeConfig, overview: any, request: HttpRequest): Promise<void> {
  const pending = overview?.pendingConfigs as Record<string, any> | undefined;
  if (!pending || Object.keys(pending).length === 0) return;
  const ids = [...new Set(Object.values(pending).map((m) => m.monitorQueryId).filter(Boolean))];
  if (ids.length === 0) return;
  let priorRuns: Array<{ monitorQueryId: string; locationId: string; timestamp: string }> = [];
  try {
    const res = await request(
      'POST',
      `${config.kibanaUrl}/internal/synthetics/overview_status/stale?${WINDOW}`,
      { ...config, timeoutMs: 15_000, headers: INTERNAL },
      { monitorQueryIds: ids }
    );
    if (res.status !== 200) return;
    priorRuns = JSON.parse(res.body).priorRuns ?? [];
  } catch {
    return;
  }
  overview.staleConfigs ??= {};
  for (const [key, meta] of Object.entries(pending)) {
    const runs = priorRuns.filter((r) => r.monitorQueryId === meta.monitorQueryId);
    const scheduleMinutes = Number(meta.schedule) || 0;
    if (runs.some((r) => isRunStale(r.timestamp, scheduleMinutes))) {
      overview.staleConfigs[key] = meta;
      delete pending[key];
    }
  }
}

export async function syntheticsStatus(
  config: WorktreeConfig,
  { request = httpRequest }: SyntheticsDeps = {}
): Promise<SyntheticsStatus> {
  const notes: string[] = [];
  const read = async (what: string, path: string, headers: Record<string, string>): Promise<any> => {
    try {
      const res = await request('GET', `${config.kibanaUrl}${path}`, { ...config, timeoutMs: 15_000, headers });
      if (res.status !== 200) {
        notes.push(`Could not read ${what}: Kibana answered ${res.status}.`);
        return undefined;
      }
      return JSON.parse(res.body);
    } catch (error) {
      notes.push(`Could not read ${what}: ${(error as Error).message}.`);
      return undefined;
    }
  };

  const [overview, locations, fleet] = await Promise.all([
    // Same live window as the Synthetics page. Without a range, Kibana skips its freshness check and
    // reports a monitor whose agent stopped as its last known up/down instead of stale.
    read('the monitors', `/internal/synthetics/overview_status?${WINDOW}`, INTERNAL),
    read('the private locations', '/api/synthetics/private_locations', API_VERSION),
    read('the Fleet agents', '/api/fleet/agents?perPage=100&showInactive=false', API_VERSION),
  ]);

  await promoteStalePending(config, overview, request);

  const monitors: MonitorInfo[] = [];
  const emptyCounts = (): Record<MonitorStatus, number> => ({ up: 0, down: 0, pending: 0, stale: 0, disabled: 0 });
  const countsPerLocation = new Map<string, Record<MonitorStatus, number>>();
  for (const [key, status] of BUCKETS) {
    for (const monitor of Object.values<any>(overview?.[key] ?? {})) {
      for (const l of (monitor.locations ?? []) as Array<{ id: string }>) {
        const counts = countsPerLocation.get(l.id) ?? emptyCounts();
        counts[status]++;
        countsPerLocation.set(l.id, counts);
      }
      monitors.push({
        name: monitor.name,
        type: monitor.type,
        status,
        locations: (monitor.locations ?? []).map((l: { label: string }) => l.label),
        url: `${config.kibanaUrl}/app/synthetics/monitor/${encodeURIComponent(monitor.configId)}`,
      });
    }
  }
  monitors.sort((a, b) => a.name.localeCompare(b.name));
  const counts = emptyCounts();
  for (const m of monitors) counts[m.status]++;

  const rawLocations = (Array.isArray(locations) ? locations : (locations?.items ?? [])) as Array<{
    id: string;
    label: string;
    agentPolicyId?: string;
  }>;
  const locationByPolicy = new Map(rawLocations.map((l) => [l.agentPolicyId, l.label]));
  const rawAgents = (fleet?.items ?? []) as any[];

  const agents: AgentInfo[] = rawAgents.map((agent) => ({
    name: agent.local_metadata?.host?.hostname ?? String(agent.id).slice(0, 8),
    status: agent.status ?? 'unknown',
    lastCheckin: agent.last_checkin ?? null,
    location: locationByPolicy.get(agent.policy_id) ?? (agent.policy_id === 'fleet-server-policy' ? 'Fleet Server' : null),
  }));

  const privateLocations: LocationInfo[] = rawLocations.map((l) => {
    const mine = rawAgents.filter((a) => a.policy_id === l.agentPolicyId);
    const locationCounts = countsPerLocation.get(l.id) ?? emptyCounts();
    const checkins = mine.map((a) => a.last_checkin).filter(Boolean).sort();
    return {
      id: l.id,
      label: l.label,
      monitors: Object.values(locationCounts).reduce((a, b) => a + b, 0),
      counts: locationCounts,
      lastCheckin: checkins.at(-1) ?? null,
      agentsOnline: fleet ? mine.filter((a) => a.status === 'online').length : null,
      agentsTotal: fleet ? mine.length : null,
    };
  });

  return {
    monitors,
    counts,
    privateLocations,
    agents: agents.sort((a, b) => a.name.localeCompare(b.name)),
    notes,
  };
}
