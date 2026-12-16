import { setTimeout as sleep } from 'node:timers/promises';
import { httpRequest } from './http.ts';
import type { HttpRequest } from './http.ts';
import { verifySet } from './verify.ts';
import { CATALOG } from './catalog.ts';
import type { HttpGet } from './http.ts';
import type { Job, ResourceItem, SloSpec, StarterSet, WorktreeConfig } from './types.ts';

/** Every Kibana object the hub creates carries this tag, so cleanup removes exactly those. */
export const HUB_TAG = 'data-hub';
export const setTag = (setId: string) => `${HUB_TAG}-${setId}`;

const SLO_API = '/api/observability/slos';
const SLO_HEADERS = { 'elastic-api-version': '2023-10-31' };

type Window = { value: number; unit: 'm' | 'h' };

/**
 * Same defaults as Kibana's burn-rate rule editor (slo/public/components/burn_rate_rule_editor/constants.ts).
 * Thresholds depend on the SLO time window.
 */
const BURN_RATE_DEFAULTS: Record<string, Array<[number, Window, Window, string]>> = {
  '7d': [
    [3.36, { value: 1, unit: 'h' }, { value: 5, unit: 'm' }, 'slo.burnRate.alert'],
    [1.4, { value: 6, unit: 'h' }, { value: 30, unit: 'm' }, 'slo.burnRate.high'],
    [0.7, { value: 24, unit: 'h' }, { value: 120, unit: 'm' }, 'slo.burnRate.medium'],
    [0.234, { value: 72, unit: 'h' }, { value: 360, unit: 'm' }, 'slo.burnRate.low'],
  ],
  '30d': [
    [14.4, { value: 1, unit: 'h' }, { value: 5, unit: 'm' }, 'slo.burnRate.alert'],
    [6, { value: 6, unit: 'h' }, { value: 30, unit: 'm' }, 'slo.burnRate.high'],
    [3, { value: 24, unit: 'h' }, { value: 120, unit: 'm' }, 'slo.burnRate.medium'],
    [1, { value: 72, unit: 'h' }, { value: 360, unit: 'm' }, 'slo.burnRate.low'],
  ],
};

const toMinutes = ({ value, unit }: Window) => (unit === 'h' ? value * 60 : value);
const durationMinutes = (duration: string) => {
  const match = duration.match(/^(\d+)([mhd])$/);
  if (!match) throw new Error(`Unsupported SLO duration "${duration}"`);
  const value = Number(match[1]);
  return match[2] === 'd' ? value * 1440 : match[2] === 'h' ? value * 60 : value;
};

/** The request Kibana's SLO page sends when it creates the default burn-rate rule. */
export function burnRateRuleBody(sloId: string, slo: SloSpec, tags: string[]) {
  const defaults = BURN_RATE_DEFAULTS[slo.timeWindow.duration];
  if (!defaults) throw new Error(`No burn-rate defaults for a ${slo.timeWindow.duration} SLO`);
  const sloMinutes = durationMinutes(slo.timeWindow.duration);
  return {
    name: `${slo.name} Burn Rate rule`,
    rule_type_id: 'slo.rules.burnRate',
    consumer: 'slo',
    schedule: { interval: '1m' },
    enabled: true,
    actions: [],
    tags,
    params: {
      sloId,
      windows: defaults.map(([burnRateThreshold, longWindow, shortWindow, actionGroup], i) => ({
        id: `window-${i + 1}`,
        burnRateThreshold,
        maxBurnRateThreshold: Math.floor(sloMinutes / toMinutes(longWindow)),
        longWindow,
        shortWindow,
        actionGroup,
      })),
    },
  };
}

export interface ResourceDeps {
  request?: HttpRequest;
  get?: HttpGet;
  /** How long to wait for the set's first documents before creating resources. */
  waitForDataMs?: number;
  pollMs?: number;
  /** Clock for the data age, replaceable in tests. */
  now?: () => number;
}

/** Newest @timestamp of a set's own events, or null when there are none or ES can't be read. */
async function latestEventAt(
  config: WorktreeConfig,
  freshness: NonNullable<NonNullable<StarterSet['resources']>['freshness']>,
  request: HttpRequest
): Promise<number | null> {
  try {
    const { status, body } = await request(
      'POST',
      `${config.esHost}/${encodeURIComponent(freshness.index)}/_search?ignore_unavailable=true`,
      { ...config, timeoutMs: 10000 },
      {
        size: 0,
        query: { match: { [freshness.field]: freshness.value } },
        aggs: { latest: { max: { field: '@timestamp' } } },
      }
    );
    if (status !== 200) return null;
    const value = parse(body).aggregations?.latest?.value;
    return typeof value === 'number' ? value : null;
  } catch {
    return null;
  }
}

function parse(body: string): any {
  try {
    return JSON.parse(body);
  } catch {
    return {};
  }
}

function apiError(what: string, status: number, body: string): Error {
  const message = parse(body).message ?? body.slice(0, 300);
  return new Error(`${what} failed (HTTP ${status}): ${message}`);
}

/** Finds an SLO the hub created earlier for this set, so a re-run reuses it instead of duplicating. */
async function findSlo(config: WorktreeConfig, set: StarterSet, request: HttpRequest) {
  const url = `${config.kibanaUrl}${SLO_API}/_definitions?tags=${encodeURIComponent(setTag(set.id))}&perPage=100`;
  const { status, body } = await request('GET', url, { ...config, headers: SLO_HEADERS });
  if (status !== 200) throw apiError('Searching SLOs', status, body);
  const results: Array<{ id: string; name: string }> = parse(body).results ?? [];
  return results.find((slo) => slo.name === set.resources?.slo.name);
}

async function findRule(config: WorktreeConfig, set: StarterSet, sloId: string, request: HttpRequest) {
  const filter = encodeURIComponent(`alert.attributes.tags:"${setTag(set.id)}"`);
  const url = `${config.kibanaUrl}/api/alerting/rules/_find?filter=${filter}&per_page=100`;
  const { status, body } = await request('GET', url, config);
  if (status !== 200) throw apiError('Searching rules', status, body);
  const rules: Array<{ id: string; name: string; params?: { sloId?: string } }> = parse(body).data ?? [];
  return rules.find((rule) => rule.params?.sloId === sloId);
}

/**
 * Creates the set's Kibana objects (SLO, burn-rate rule). Idempotent: objects already
 * created for this set are reused. Throws on any API error.
 */
export async function createResources(
  set: StarterSet,
  config: WorktreeConfig,
  { request = httpRequest }: ResourceDeps = {}
): Promise<ResourceItem[]> {
  const spec = set.resources;
  if (!spec) return [];
  const tags = [HUB_TAG, setTag(set.id)];
  const items: ResourceItem[] = [];

  let slo = await findSlo(config, set, request);
  let sloCreated = false;
  if (!slo) {
    const { status, body } = await request(
      'POST',
      `${config.kibanaUrl}${SLO_API}`,
      { ...config, headers: SLO_HEADERS, timeoutMs: 30000 },
      { ...spec.slo, tags }
    );
    if (status !== 200) throw apiError('Creating the SLO', status, body);
    slo = { id: parse(body).id, name: spec.slo.name };
    sloCreated = true;
  }
  items.push({
    kind: 'slo',
    id: slo.id,
    name: slo.name,
    url: `${config.kibanaUrl}/app/slos/${encodeURIComponent(slo.id)}`,
    reused: !sloCreated,
  });

  if (spec.burnRateRule) {
    let rule: { id: string; name: string } | undefined = sloCreated ? undefined : await findRule(config, set, slo.id, request);
    const reused = Boolean(rule);
    if (!rule) {
      const ruleBody = burnRateRuleBody(slo.id, spec.slo, tags);
      const { status, body } = await request('POST', `${config.kibanaUrl}/api/alerting/rule`, { ...config, timeoutMs: 30000 }, ruleBody);
      if (status !== 200) throw apiError('Creating the burn-rate rule', status, body);
      rule = { id: parse(body).id, name: ruleBody.name };
    }
    items.push({
      kind: 'rule',
      id: rule.id,
      name: rule.name,
      url: `${config.kibanaUrl}/app/rules/rule/${encodeURIComponent(rule.id)}`,
      reused,
    });
  }
  return items;
}

/**
 * Called once a set's data starts flowing. Waits for the first documents (an SLO on an
 * empty index pattern can fail to start), then creates the resources. Never throws:
 * the outcome is recorded on job.resources.
 */
export async function provisionForJob(
  job: Job,
  set: StarterSet,
  config: WorktreeConfig,
  deps: ResourceDeps = {}
): Promise<void> {
  if (!set.resources) return;
  const { waitForDataMs = 180_000, pollMs = 5000, get } = deps;
  job.resources = { status: 'waiting', items: [] };
  try {
    const deadline = Date.now() + waitForDataMs;
    for (;;) {
      if (job.status === 'stopped' || job.status === 'failed') {
        job.resources = { status: 'skipped', items: [], error: `Job ${job.status} before data arrived` };
        return;
      }
      const check = await verifySet(set, config, get);
      if (check.ok) break;
      if (Date.now() > deadline) {
        throw new Error(`No documents in ${set.verify.indexPattern} after ${Math.round(waitForDataMs / 1000)} s`);
      }
      await sleep(pollMs);
    }
    job.resources = { status: 'creating', items: [] };
    job.resources = { status: 'created', items: await createResources(set, config, deps) };
  } catch (error) {
    job.resources = { status: 'failed', items: [], error: (error as Error).message };
  }
}

/**
 * The starter set an object belongs to, from its data-hub-<set> tag. Status results carry it so an
 * agent passes "slo-burning" to cleanup_resources, not the SLO's own id.
 */
function setIdFromTags(tags: unknown): string | null {
  const prefix = `${HUB_TAG}-`;
  const tag = Array.isArray(tags)
    ? tags.find((t): t is string => typeof t === 'string' && t.startsWith(prefix))
    : undefined;
  return tag ? tag.slice(prefix.length) : null;
}

export interface SloStatus {
  /** Starter set id, for example "slo-burning". */
  setId: string | null;
  name: string;
  id: string;
  url: string;
  /** HEALTHY, DEGRADING, VIOLATED or NO_DATA, as Kibana computes it. */
  status: string;
  sliValue: number | null;
  errorBudgetRemaining: number | null;
  summaryUpdatedAt: string | null;
  /** Newest event of this set's data (ISO), null when unknown. */
  lastEventAt: string | null;
  /** Minutes since lastEventAt, null when unknown. STALE_DATA_MINUTES (freshness.ts) or more: no data is arriving. */
  dataAgeMinutes: number | null;
}

export interface RuleStatus {
  /** Starter set id, for example "slo-burning". */
  setId: string | null;
  name: string;
  id: string;
  url: string;
  sloId: string | null;
  enabled: boolean;
  activeAlerts: number | null;
  lastOutcome: string | null;
}

/** Reads back what Kibana says about the hub's SLOs and rules: status, SLI, budget, active alerts. */
export async function resourcesStatus(
  config: WorktreeConfig,
  { request = httpRequest, now = Date.now }: ResourceDeps = {}
): Promise<{ slos: SloStatus[]; rules: RuleStatus[] }> {
  const defs = await request(
    'GET',
    `${config.kibanaUrl}${SLO_API}/_definitions?tags=${HUB_TAG}&perPage=100`,
    { ...config, headers: SLO_HEADERS }
  );
  if (defs.status !== 200) throw apiError('Searching SLOs', defs.status, defs.body);

  const slos: SloStatus[] = [];
  for (const def of (parse(defs.body).results ?? []) as Array<{ id: string; name: string; tags?: string[] }>) {
    const res = await request('GET', `${config.kibanaUrl}${SLO_API}/${encodeURIComponent(def.id)}`, {
      ...config,
      headers: SLO_HEADERS,
    });
    const slo = res.status === 200 ? parse(res.body) : undefined;
    const summary = slo?.summary;
    const setId = setIdFromTags(def.tags ?? slo?.tags);
    const freshness = CATALOG.find((s) => s.id === setId)?.resources?.freshness;
    const latest = freshness ? await latestEventAt(config, freshness, request) : null;
    slos.push({
      lastEventAt: latest === null ? null : new Date(latest).toISOString(),
      dataAgeMinutes: latest === null ? null : Math.max(0, Math.floor((now() - latest) / 60000)),
      setId,
      name: def.name,
      id: def.id,
      url: `${config.kibanaUrl}/app/slos/${encodeURIComponent(def.id)}`,
      status: summary?.status ?? 'UNKNOWN',
      sliValue: summary?.sliValue ?? null,
      errorBudgetRemaining: summary?.errorBudget?.remaining ?? null,
      summaryUpdatedAt: summary?.summaryUpdatedAt ?? null,
    });
  }

  const filter = encodeURIComponent(`alert.attributes.tags:"${HUB_TAG}"`);
  const found = await request('GET', `${config.kibanaUrl}/api/alerting/rules/_find?filter=${filter}&per_page=100`, config);
  if (found.status !== 200) throw apiError('Searching rules', found.status, found.body);
  const rules: RuleStatus[] = ((parse(found.body).data ?? []) as any[]).map((rule) => ({
    setId: setIdFromTags(rule.tags),
    name: rule.name,
    id: rule.id,
    url: `${config.kibanaUrl}/app/rules/rule/${encodeURIComponent(rule.id)}`,
    sloId: rule.params?.sloId ?? null,
    enabled: rule.enabled !== false,
    activeAlerts: rule.last_run?.alerts_count?.active ?? null,
    lastOutcome: rule.last_run?.outcome ?? null,
  }));

  return { slos, rules };
}

export interface ResetResult {
  /** False for a preview: nothing was deleted. */
  deleted: boolean;
  /** The set's indices: the ones deleted, or for a preview, the ones a confirmed reset deletes. */
  indices: string[];
  deletedIndices: string[];
  /** This set plus the sets that write to the same indices; all of them lose their data. */
  affectedSets: string[];
}

/**
 * Deletes a set's ingested data so it can start fresh. Plain indices only, deleted by
 * exact name (works with action.destructive_requires_name). Refuses while a job is still
 * writing to them, because the generator would recreate the indices straight away.
 *
 * Without `confirm` it only previews: agents called it straight away and told the developer
 * after the fact that another set's data went too. The preview has to come first.
 */
export async function resetData(
  set: StarterSet,
  config: WorktreeConfig,
  jobs: Job[],
  { request = httpRequest, confirm = false }: ResourceDeps & { confirm?: boolean } = {}
): Promise<ResetResult> {
  if (!set.dataReset) throw new Error(`Resetting data is not supported for ${set.id} yet.`);
  const affectedSets = [set.id, ...set.dataReset.sharedWith];
  const writing = jobs.filter(
    (j) => j.status === 'running' && j.worktree === config.name && affectedSets.includes(j.setId)
  );
  if (writing.length) {
    throw new Error(
      `Stop ${writing.map((j) => `${j.id} (${j.setId})`).join(', ')} first: it is still writing to ${set.dataReset.indexPattern}.`
    );
  }

  const list = await request(
    'GET',
    `${config.esHost}/_cat/indices/${encodeURIComponent(set.dataReset.indexPattern)}?format=json&h=index`,
    { ...config, timeoutMs: 15000 }
  );
  if (list.status !== 200) throw apiError('Listing indices', list.status, list.body);
  const indices = ((parse(list.body) ?? []) as Array<{ index: string }>).map((i) => i.index).sort();
  if (!confirm) return { deleted: false, indices, deletedIndices: [], affectedSets };

  const deletedIndices: string[] = [];
  for (const index of indices) {
    const res = await request('DELETE', `${config.esHost}/${encodeURIComponent(index)}`, { ...config, timeoutMs: 30000 });
    if (res.status !== 200) throw apiError(`Deleting ${index}`, res.status, res.body);
    deletedIndices.push(index);
  }
  return { deleted: true, indices, deletedIndices, affectedSets };
}

export interface CleanupResult {
  deletedRules: string[];
  deletedSlos: string[];
  errors: string[];
}

/** Deletes the rules, then the SLOs, tagged by the hub (for one set, or all sets). Data in ES is left alone. */
export async function cleanupResources(
  config: WorktreeConfig,
  setId: string | undefined,
  { request = httpRequest }: ResourceDeps = {}
): Promise<CleanupResult> {
  const tag = setId ? setTag(setId) : HUB_TAG;
  const result: CleanupResult = { deletedRules: [], deletedSlos: [], errors: [] };

  const filter = encodeURIComponent(`alert.attributes.tags:"${tag}"`);
  const rules = await request('GET', `${config.kibanaUrl}/api/alerting/rules/_find?filter=${filter}&per_page=100`, config);
  if (rules.status !== 200) throw apiError('Searching rules', rules.status, rules.body);
  for (const rule of (parse(rules.body).data ?? []) as Array<{ id: string; name: string }>) {
    const res = await request('DELETE', `${config.kibanaUrl}/api/alerting/rule/${encodeURIComponent(rule.id)}`, config);
    if (res.status === 204 || res.status === 200) result.deletedRules.push(rule.name);
    else result.errors.push(`Rule "${rule.name}": HTTP ${res.status}`);
  }

  const slos = await request(
    'GET',
    `${config.kibanaUrl}${SLO_API}/_definitions?tags=${encodeURIComponent(tag)}&perPage=100`,
    { ...config, headers: SLO_HEADERS }
  );
  if (slos.status !== 200) throw apiError('Searching SLOs', slos.status, slos.body);
  for (const slo of (parse(slos.body).results ?? []) as Array<{ id: string; name: string }>) {
    const res = await request(
      'DELETE',
      `${config.kibanaUrl}${SLO_API}/${encodeURIComponent(slo.id)}`,
      { ...config, headers: SLO_HEADERS, timeoutMs: 30000 }
    );
    if (res.status === 204 || res.status === 200) result.deletedSlos.push(slo.name);
    else result.errors.push(`SLO "${slo.name}": HTTP ${res.status}`);
  }
  return result;
}
