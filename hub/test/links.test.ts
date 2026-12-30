import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSet } from '../core/catalog.ts';
import { discoverUrl, exploreLinks } from '../core/links.ts';

test('Discover link opens ES|QL on the set index pattern', () => {
  assert.equal(
    discoverUrl('http://localhost:5607', 'kbn-data-forge*'),
    "http://localhost:5607/app/discover#/?_a=(dataSource:(type:esql),query:(esql:'FROM%20kbn-data-forge*%20%7C%20LIMIT%20100'))"
  );
});

test('explore links put Discover first, then the set pages', () => {
  const links = exploreLinks(getSet('slo-burning'), { kibanaUrl: 'http://localhost:5607' });
  assert.match(links[0].url, /\/app\/discover#/);
  assert.equal(links[1].url, 'http://localhost:5607/app/slos');
  assert.equal(links[2].url, 'http://localhost:5607/app/observability/alerts');
});
