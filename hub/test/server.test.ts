import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import Http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Runner } from '../core/runner.ts';
import { startHub } from '../server/app.ts';
import { CONFIG, okProbes } from './helpers.ts';

const runner = new Runner({
  commandFor: (step) => ({ cmd: 'sh', args: ['-c', `echo ran ${step.args.join(' ')}`], cwd: process.cwd() }),
});
const hub = await startHub(
  {
    runner,
    probes: okProbes,
    resolveWorktree: (name) => {
      if (name !== CONFIG.name) throw new Error(`Unknown worktree "${name}"`);
      return CONFIG;
    },
    listWorktrees: () => [CONFIG],
  },
  0
);
const client = new Client({ name: 'hub-test', version: '0.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(hub.url)));

after(async () => {
  runner.stopAll();
  await client.close();
  await hub.close();
});

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as Array<{ text: string }>)[0].text;
  return { isError: result.isError === true, text, data: result.isError ? undefined : JSON.parse(text) };
};

test('exposes the expected tools', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((t) => t.name).sort(),
    [
      'check_prerequisites',
      'cleanup_resources',
      'get_job',
      'list_jobs',
      'list_sets',
      'list_worktrees',
      'recommend',
      'reset_data',
      'resources_status',
      'run_set',
      'stop_job',
      'verify_set',
    ]
  );
});

test('recommend returns the burn-rate set first, with next steps', async () => {
  const { data } = await call('recommend', { useCase: 'SLO burn rate alerts' });
  assert.equal(data.recommendations[0].id, 'slo-burning');
  assert.match(data.nextSteps[0], /Run slo-burning/);
});

test('list_worktrees reports which Kibana is up and never exposes credentials', async () => {
  const { text, data } = await call('list_worktrees');
  assert.ok(!text.includes('topsecret'));
  assert.ok(!text.includes('"username"'));
  assert.equal(data.worktrees[0].kibanaUp, true);
  assert.match(data.nextSteps[0], /Kibana is up in: test-wt/);
});

test('offers a getting-started prompt and server instructions', async () => {
  const { prompts } = await client.listPrompts();
  assert.deepEqual(prompts.map((p) => p.name), ['getting-started']);
  const prompt = await client.getPrompt({ name: 'getting-started' });
  assert.match((prompt.messages[0].content as { text: string }).text, /list_worktrees/);
  assert.match(client.getInstructions() ?? '', /nextSteps/);
});

test('run_set starts a job that runs the catalog args', async () => {
  const { data } = await call('run_set', { setId: 'synthetics-minimal', worktree: CONFIG.name });
  assert.equal(data.started, true);
  const jobId = data.job.id;

  let job;
  for (let i = 0; i < 100; i++) {
    job = (await call('get_job', { jobId })).data;
    if (job.status !== 'running') break;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(job.status, 'succeeded');
  assert.deepEqual(job.logTail, ['ran synthetics', 'ran synthetics monitors --minimal']);
  assert.match(job.nextSteps[0], /Synthetics overview/);
});

test('unknown set and unknown worktree are reported as tool errors', async () => {
  assert.match((await call('run_set', { setId: 'nope', worktree: CONFIG.name })).text, /Unknown starter set/);
  const bad = await call('run_set', { setId: 'apm-simple', worktree: '/etc' });
  assert.equal(bad.isError, true);
  assert.match(bad.text, /Unknown worktree/);
});

test('requests with a non-localhost Host header are rejected', async () => {
  const status = await new Promise<number>((resolve, reject) => {
    Http.get({ host: '127.0.0.1', port: hub.port, path: '/health', headers: { host: 'evil.example:80' } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    }).on('error', reject);
  });
  assert.equal(status, 403);
});
