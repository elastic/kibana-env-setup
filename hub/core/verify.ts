import { httpGet } from './http.ts';
import type { HttpGet } from './http.ts';
import type { StarterSet, WorktreeConfig } from './types.ts';

export interface VerifyResult {
  ok: boolean;
  count: number | null;
  detail: string;
}

/** run-data.sh is silent on success, so each set is confirmed by counting its documents in ES. */
export async function verifySet(
  set: StarterSet,
  config: WorktreeConfig,
  get: HttpGet = httpGet
): Promise<VerifyResult> {
  // A set that writes nothing to Elasticsearch (apm-tbs-basic) has no index to count: its step
  // already fails on any error from Kibana, so reaching this point means it worked.
  if (!set.verify.indexPattern) {
    return { ok: true, count: null, detail: set.verify.description };
  }
  const url = `${config.esHost}/${encodeURIComponent(set.verify.indexPattern)}/_count?ignore_unavailable=true`;
  try {
    const { status, body } = await get(url, { ...config, timeoutMs: 10000 });
    if (status !== 200) {
      return { ok: false, count: null, detail: `Elasticsearch answered ${status} for ${set.verify.indexPattern}` };
    }
    const count = Number(JSON.parse(body).count ?? 0);
    return {
      ok: count > 0,
      count,
      detail:
        count > 0
          ? `${count} documents in ${set.verify.indexPattern}: ${set.verify.description}`
          : `No documents in ${set.verify.indexPattern} yet`,
    };
  } catch (error) {
    return { ok: false, count: null, detail: `Could not query Elasticsearch: ${(error as Error).message}` };
  }
}
