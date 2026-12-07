import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recommend, tokenize } from '../core/advisor.ts';
import { CATALOG } from '../core/catalog.ts';

const top = (useCase: string) => recommend(useCase, CATALOG)[0]?.id;

test('tokenize drops stop words and plural s', () => {
  assert.deepEqual(tokenize("I'm testing the SLO burn rate alerts"), ['slo', 'burn', 'rate', 'alert']);
});

test('burn rate alerting points to the failing SLO set', () => {
  assert.equal(top('I am testing SLO burn rate alerts'), 'slo-burning');
});

test('plain SLO creation points to the healthy SLO set', () => {
  assert.equal(top('create an SLO'), 'slo-healthy');
});

test('private locations point to Synthetics', () => {
  assert.equal(top('debugging a private location whose agent is offline'), 'synthetics-minimal');
});

test('traces and service map point to APM', () => {
  assert.equal(top('working on the service map and traces'), 'apm-simple');
});

test('unrelated use case returns nothing instead of a guess', () => {
  assert.deepEqual(recommend('kubernetes node drain', CATALOG), []);
});

test('every catalog entry is well formed', () => {
  const ids = new Set<string>();
  for (const set of CATALOG) {
    assert.ok(!ids.has(set.id), `duplicate id ${set.id}`);
    ids.add(set.id);
    assert.ok(set.steps.length > 0, `${set.id} has no steps`);
    assert.ok(set.contents.length > 0, `${set.id} does not describe its data`);
    set.steps.forEach((step, i) => {
      if (step.longRunning) assert.equal(i, set.steps.length - 1, `${set.id}: long-running step must be last`);
    });
  }
});
