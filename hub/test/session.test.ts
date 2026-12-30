import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { Runner } from '../core/runner.ts';
import { startHub } from '../server/app.ts';
import { CONFIG, okProbes } from './helpers.ts';

const hub = await startHub(
  { runner: new Runner(), probes: okProbes, resolveWorktree: () => CONFIG, listWorktrees: () => [CONFIG] },
  0
);
after(() => hub.close());

const post = (headers: Record<string, string>, body: unknown) =>
  fetch(hub.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify(body),
  });

test('an unknown session id gets 404, so clients start a new session (as after a hub restart)', async () => {
  const res = await post({ 'mcp-session-id': 'from-before-the-restart' }, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(res.status, 404);
  assert.match((await res.json()).error.message, /Session not found/);
});

test('a GET with an unknown session id also gets 404', async () => {
  const res = await fetch(hub.url, { headers: { 'mcp-session-id': 'gone', accept: 'text/event-stream' } });
  assert.equal(res.status, 404);
});

test('a request without a session that is not an initialize still gets 400', async () => {
  const res = await post({}, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(res.status, 400);
});
