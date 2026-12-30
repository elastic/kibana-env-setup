import { test } from 'node:test';
import assert from 'node:assert/strict';
import Net from 'node:net';
import { Runner } from '../core/runner.ts';
import { startHub } from '../server/app.ts';
import { CONFIG, okProbes } from './helpers.ts';

test('close() returns even while a request is still open (like an MCP event stream)', async () => {
  const hub = await startHub(
    {
      runner: new Runner(),
      probes: okProbes,
      resolveWorktree: () => CONFIG,
      listWorktrees: () => [CONFIG],
    },
    0
  );

  // Send request headers promising a body that never arrives, so the connection stays active.
  const socket = Net.connect(hub.port, '127.0.0.1');
  socket.on('error', () => {});
  await new Promise<void>((resolve) => socket.once('connect', resolve));
  socket.write(
    `POST /mcp HTTP/1.1\r\nHost: localhost:${hub.port}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{`
  );
  await new Promise((resolve) => setTimeout(resolve, 100));

  const started = Date.now();
  await hub.close();
  socket.destroy();
  assert.ok(Date.now() - started < 2000, 'hub.close() should not wait for open connections');
});
