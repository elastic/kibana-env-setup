import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterResetPreview } from '../core/guide.ts';

// The preview's next steps are what an agent passes on before anything is deleted.

test('the preview names the other set that loses its data, and asks before deleting', () => {
  const steps = afterResetPreview('slo-burning', ['slo-burning', 'slo-healthy'], ['i1', 'i2']);
  assert.match(steps[0], /Nothing is deleted yet/);
  assert.match(steps[0], /deletes 2 indices/);
  assert.match(steps[0], /slo-healthy uses the same indices, so it loses its data too/);
  assert.match(steps[1], /confirm: true/);
});

test('a set with its own indices gets no sharing warning', () => {
  const steps = afterResetPreview('solo', ['solo'], ['i1']);
  assert.match(steps[0], /deletes 1 index\.$/);
});

test('with no data there is nothing to confirm', () => {
  assert.deepEqual(afterResetPreview('slo-burning', ['slo-burning', 'slo-healthy'], []), [
    'There is no slo-burning data to delete, so there is nothing to reset.',
  ]);
});
