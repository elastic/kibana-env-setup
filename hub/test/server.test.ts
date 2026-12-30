import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import Http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { AGENT_TOOLS } from '../core/agent-builder.ts';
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
      'break_scenario',
      'check_prerequisites',
      'cleanup_resources',
      'fix_scenario',
      'get_job',
      'list_jobs',
      'list_scenarios',
      'list_sets',
      'list_worktrees',
      'recommend',
      'reset_data',
      'resources_status',
      'run_set',
      'setup_agent_builder',
      'stop_job',
      'synthetics_status',
      'tbs_status',
      'verify_set',
    ]
  );
});

test('every tool the Agent Builder agent gets exists on the hub', async () => {
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.deepEqual(AGENT_TOOLS.filter((t) => !names.includes(t)), []);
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

async function rest(method: string, path: string, headers: Record<string, string> = {}, body?: unknown) {
  return new Promise<{ status: number; data: any }>((resolve, reject) => {
    const req = Http.request(
      { host: '127.0.0.1', port: hub.port, path, method, headers: { host: `localhost:${hub.port}`, ...headers } },
      (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => {
          let data: any = text;
          try {
            data = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode ?? 0, data });
        });
      }
    );
    req.on('error', reject);
    if (body !== undefined) req.write(JSON.stringify(body));
    req.end();
  });
}

test('web API returns the same results as the tools', async () => {
  const sets = await rest('GET', '/api/sets');
  assert.equal(sets.status, 200);
  assert.equal(sets.data.sets.length, 5);
  const rec = await rest('POST', '/api/recommend', { 'x-hub-request': '1' }, { useCase: 'SLO burn rate alerts' });
  assert.equal(rec.data.recommendations[0].id, 'slo-burning');
  const wts = await rest('GET', '/api/worktrees');
  assert.equal(wts.data.worktrees[0].kibanaUp, true);
});

test('web API runs a set and lists the job with next steps', async () => {
  const run = await rest('POST', '/api/jobs', { 'x-hub-request': '1' }, { setId: 'apm-simple', worktree: CONFIG.name });
  assert.equal(run.status, 200);
  assert.equal(run.data.started, true);
  const jobs = await rest('GET', '/api/jobs');
  const job = jobs.data.find((j: any) => j.id === run.data.job.id);
  assert.ok(job.nextSteps.length > 0);
});

test('web API rejects writes without the x-hub-request header', async () => {
  const res = await rest('POST', '/api/jobs', {}, { setId: 'apm-simple', worktree: CONFIG.name });
  assert.equal(res.status, 403);
});

test('requests from another website are rejected, even reads', async () => {
  const res = await rest('GET', '/api/sets', { origin: 'https://evil.example' });
  assert.equal(res.status, 403);
  const own = await rest('GET', '/api/sets', { origin: `http://localhost:${hub.port}` });
  assert.equal(own.status, 200);
});

test('web API reports bad input as 400 with a message', async () => {
  const res = await rest('POST', '/api/jobs', { 'x-hub-request': '1' }, { setId: 'apm-simple' });
  assert.equal(res.status, 400);
  assert.match(res.data.error, /"worktree" is required/);
});

test('serves the page at /', async () => {
  const res = await rest('GET', '/');
  assert.equal(res.status, 200);
  assert.match(String(res.data), /Kibana data hub/);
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
