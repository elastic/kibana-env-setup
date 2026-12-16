import { httpRequest } from './http.ts';
import type { HttpRequest } from './http.ts';
import type { WorktreeConfig } from './types.ts';

/**
 * The APM tail-based sampling settings of a worktree, read from the same internal route
 * run-data tbs uses (GET /internal/tail_sampling, elastic/kibana PR 309301). TBS has no Kibana
 * page yet, so this is the only place to see whether the saved config reached the control API.
 */

export type TbsPolicyState = 'pending' | 'synced' | 'failed';

export interface TbsStatus {
  /** False when this Kibana has no tail-sampling routes, or the feature flag is off (404). */
  available: boolean;
  saved: boolean;
  enabled: boolean;
  policies: number;
  policyState: TbsPolicyState | null;
  updatedAt: string | null;
  updatedBy: string | null;
  /** What could not be read, and why. */
  notes: string[];
}

export interface TbsDeps {
  request?: HttpRequest;
}

const INTERNAL = { 'x-elastic-internal-origin': 'Kibana' };

const empty = (available: boolean, notes: string[] = []): TbsStatus => ({
  available,
  saved: false,
  enabled: false,
  policies: 0,
  policyState: null,
  updatedAt: null,
  updatedBy: null,
  notes,
});

export async function tbsStatus(config: WorktreeConfig, { request = httpRequest }: TbsDeps = {}): Promise<TbsStatus> {
  let res;
  try {
    res = await request('GET', `${config.kibanaUrl}/internal/tail_sampling`, { ...config, timeoutMs: 15_000, headers: INTERNAL });
  } catch (error) {
    return empty(true, [`Could not read the tail-sampling settings: ${(error as Error).message}.`]);
  }
  if (res.status === 404) return empty(false);
  if (res.status !== 200) return empty(true, [`Could not read the tail-sampling settings: Kibana answered ${res.status}.`]);

  let body: any;
  try {
    body = JSON.parse(res.body);
  } catch {
    return empty(true, ['Could not read the tail-sampling settings: the answer was not JSON.']);
  }
  if (!body.saved) return empty(true);
  return {
    available: true,
    saved: true,
    enabled: body.enabled === true,
    policies: Array.isArray(body.config?.policies) ? body.config.policies.length : 0,
    policyState: body.policyState ?? null,
    updatedAt: body.updatedAt ?? null,
    updatedBy: body.updatedBy ?? null,
    notes: [],
  };
}
