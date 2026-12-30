import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Runner } from '../core/runner.ts';
import { startHub } from '../server/app.ts';
import { CONFIG, okProbes } from './helpers.ts';

// Two worktrees with Kibana running: without a worktree in the URL, nothing says which one to use.
const configs = ['a', 'b'].map((name) => ({ ...CONFIG, name, path: `/wt/${name}` }));
const hub = await startHub(
  {
    runner: new Runner(),
    probes: okProbes,
    listWorktrees: () => configs,
    resolveWorktree: (nameOrPath) => {
      const found = configs.find((c) => c.name === nameOrPath || c.path === nameOrPath);
      if (!found) throw new Error(`Unknown worktree "${nameOrPath}"`);
      return found;
    },
  },
  0
);
const clients: Client[] = [];

after(async () => {
  for (const client of clients) await client.close();
  await hub.close();
});

async function connect(path = '') {
  const client = new Client({ name: 'hub-test', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(hub.url + path)));
  clients.push(client);
  return client;
}

const checkPrerequisites = async (client: Client, worktree?: string) => {
  const result = await client.callTool({
    name: 'check_prerequisites',
    arguments: { setId: 'slo-burning', ...(worktree ? { worktree } : {}) },
  });
  const text = (result.content as Array<{ text: string }>)[0].text;
  return { isError: result.isError === true, text, data: result.isError ? undefined : JSON.parse(text) };
};

test('plain /mcp with several Kibanas running asks which worktree', async () => {
  const result = await checkPrerequisites(await connect());
  assert.equal(result.isError, true);
  assert.match(result.text, /More than one worktree has Kibana running \(a, b\)/);
});

test('/mcp/<worktree> ties the session to that worktree, and results say so', async () => {
  const result = await checkPrerequisites(await connect('/b'));
  assert.equal(result.isError, false);
  assert.equal(result.data.worktree, 'b');
});

test('the session worktree is authoritative: another valid name is refused', async () => {
  const result = await checkPrerequisites(await connect('/b'), 'a');
  assert.equal(result.isError, true);
  assert.match(result.text, /belongs to worktree "b", so it cannot act on "a"/);
});

test('naming the session worktree, by name or path, is allowed', async () => {
  const client = await connect('/b');
  assert.equal((await checkPrerequisites(client, 'b')).data.worktree, 'b');
  assert.equal((await checkPrerequisites(client, '/wt/b')).data.worktree, 'b');
});

test('an unknown worktree in the URL fails at connect time', async () => {
  await assert.rejects(connect('/nope'), /Unknown worktree .*nope/);
});
