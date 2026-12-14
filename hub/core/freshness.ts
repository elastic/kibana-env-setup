/**
 * Is a set's data still arriving? A burn-rate alert recovers once new data stops (its short
 * windows are empty, so the burn rate counts as 0), while the SLO stays Violated: its 7-day
 * window keeps the old failures. Kibana says nothing about it for 48 hours (the "Stale SLOs
 * threshold"), so the hub says it. The usual cause is a stopped job, for example a hub restart.
 * Shared by the page, the next steps and the shutdown message.
 */

/** No new events for this long counts as stopped: the shortest burn-rate window is 5 minutes. */
export const STALE_DATA_MINUTES = 5;

/** "12 min", "3 h", "2 days". */
export function formatAge(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}

/** Sets whose data stopped, oldest age per set, in a stable order. */
export function staleSets(
  slos: Array<{ setId: string | null; dataAgeMinutes: number | null }>
): Array<{ setId: string; ageMinutes: number }> {
  const ages = new Map<string, number>();
  for (const slo of slos) {
    if (!slo.setId || slo.dataAgeMinutes === null || slo.dataAgeMinutes < STALE_DATA_MINUTES) continue;
    ages.set(slo.setId, Math.max(ages.get(slo.setId) ?? 0, slo.dataAgeMinutes));
  }
  return [...ages].map(([setId, ageMinutes]) => ({ setId, ageMinutes })).sort((a, b) => a.setId.localeCompare(b.setId));
}
