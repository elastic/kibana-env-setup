import type { StarterSet, WorktreeConfig } from './types.ts';

export interface Link {
  label: string;
  url: string;
}

/** Discover in ES|QL mode, already querying the set's indices. */
export function discoverUrl(kibanaUrl: string, indexPattern: string): string {
  const esql = encodeURIComponent(`FROM ${indexPattern} | LIMIT 100`);
  return `${kibanaUrl}/app/discover#/?_a=(dataSource:(type:esql),query:(esql:'${esql}'))`;
}

/** Where to look in Kibana once a set has data: Discover first, then the set's own pages. */
export function exploreLinks(set: StarterSet, config: Pick<WorktreeConfig, 'kibanaUrl'>): Link[] {
  return [
    {
      label: `See the data in Discover (${set.verify.indexPattern})`,
      url: discoverUrl(config.kibanaUrl, set.verify.indexPattern),
    },
    ...set.explore.map(({ label, path }) => ({ label, url: `${config.kibanaUrl}${path}` })),
  ];
}
