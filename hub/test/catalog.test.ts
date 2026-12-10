import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG } from '../core/catalog.ts';
import { SCENARIOS } from '../core/scenarios.ts';

// The page shows one line per set and per scenario. Longer text belongs behind the info icon.
const words = (s: string) => s.trim().split(/\s+/).length;

test('every starter set has a tagline of five words or fewer', () => {
  for (const set of CATALOG) {
    assert.ok(set.tagline, `${set.id} has no tagline`);
    assert.ok(words(set.tagline) <= 5, `${set.id} tagline is too long: "${set.tagline}"`);
  }
});

test('every scenario summary is short enough for one row', () => {
  for (const scenario of SCENARIOS) {
    assert.ok(words(scenario.summary) <= 6, `${scenario.id} summary is too long: "${scenario.summary}"`);
  }
});
