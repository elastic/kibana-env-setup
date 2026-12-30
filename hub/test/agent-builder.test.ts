import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_TOOLS, connectorUrl, setupAgentBuilder, toolId } from '../core/agent-builder.ts';
import type { HttpRequest } from '../core/http.ts';
import { AGENT_ID, TOOL_NAMESPACE } from '../core/names.ts';
import { STARTER_PROMPTS } from '../core/starter-prompts.ts';
import { CONFIG } from './helpers.ts';

/** In-memory stand-in for the connector, Agent Builder tool and agent routes. */
function fakeKibana(hubTools: string[] = [...AGENT_TOOLS, 'list_jobs']) {
  const connectors: Array<{ id: string; name: string; connector_type_id: string; config: any }> = [];
  const tools = new Set<string>();
  const agents = new Map<string, any>();
  const calls: Array<{ method: string; path: string; headers?: Record<string, string>; body?: any }> = [];
  let n = 0;
  const reply = (body: unknown, status = 200) => ({ status, body: JSON.stringify(body) });
  const state = { failImport: false, unreachableHub: false };

  const request: HttpRequest = async (method, url, options, body: any) => {
    const { pathname, searchParams } = new URL(url);
    calls.push({ method, path: pathname, headers: options.headers, body });

    if (method === 'GET' && pathname === '/api/actions/connectors') return reply(connectors);
    if (method === 'POST' && pathname === '/api/actions/connector') {
      const connector = { id: `c-${++n}`, name: body.name, connector_type_id: body.connector_type_id, config: body.config };
      connectors.push(connector);
      return reply(connector);
    }
    const put = pathname.match(/^\/api\/actions\/connector\/(.+)$/);
    if (method === 'PUT' && put) {
      const connector = connectors.find((c) => c.id === put[1])!;
      assert.equal(body.connector_type_id, undefined, 'a connector update must not send its type');
      connector.config = body.config;
      return reply(connector);
    }
    if (method === 'GET' && pathname === '/internal/agent_builder/tools/_list_mcp_tools') {
      if (state.unreachableHub) return reply({ message: "Failed to list MCP tools: connect ECONNREFUSED 127.0.0.1:7801" }, 500);
      return reply({ mcpTools: hubTools.map((name) => ({ name, description: `${name} description` })) });
    }
    if (method === 'POST' && pathname === '/internal/agent_builder/tools/_bulk_create_mcp') {
      if (state.failImport) {
        return reply({ results: [{ toolId: 'data_hub.run_set', success: false, reason: { error: { message: 'boom' } } }] });
      }
      const results = body.tools.map((t: { name: string }) => {
        const id = `${body.namespace}.${t.name}`;
        const skipped = tools.has(id);
        tools.add(id);
        return { toolId: id, success: true, ...(skipped ? { skipped: true } : {}) };
      });
      const skipped = results.filter((r: any) => r.skipped).length;
      return reply({ results, summary: { total: results.length, created: results.length - skipped, skipped, failed: 0 } });
    }
    const agent = pathname.match(/^\/api\/agent_builder\/agents(?:\/(.+))?$/);
    if (agent) {
      if (method === 'GET') return agents.has(agent[1]) ? reply(agents.get(agent[1])) : reply({ message: 'not found' }, 404);
      if (method === 'POST') {
        agents.set(body.id, body);
        return reply(body);
      }
      if (method === 'PUT') {
        agents.set(agent[1], { ...agents.get(agent[1]), ...body });
        return reply(agents.get(agent[1]));
      }
    }
    return reply({ message: `unexpected ${method} ${pathname}` }, 500);
  };

  return { request, connectors, tools, agents, calls, state };
}

test('first run creates the connector, imports the tools and creates the agent', async () => {
  const kibana = fakeKibana();
  const result = await setupAgentBuilder(CONFIG, 7801, { request: kibana.request });

  assert.equal(result.connector.action, 'created');
  assert.equal(result.connector.serverUrl, `http://127.0.0.1:7801/mcp/${CONFIG.name}`);
  assert.deepEqual(kibana.connectors[0].config, { serverUrl: result.connector.serverUrl, hasAuth: false, authType: 'none' });
  assert.equal(result.tools.created, AGENT_TOOLS.length);
  assert.deepEqual(result.tools.missingOnHub, []);
  assert.equal(result.agent.action, 'created');
  assert.equal(result.url, `${CONFIG.kibanaUrl}/app/agent_builder/agents/${AGENT_ID}/conversations/new`);
  const agent = kibana.agents.get(AGENT_ID);
  assert.deepEqual(agent.configuration.tools, [{ tool_ids: AGENT_TOOLS.map(toolId) }]);
  assert.ok(agent.configuration.tools[0].tool_ids.every((id: string) => id.startsWith(`${TOOL_NAMESPACE}.`)));
});

test('the agent greets newcomers with the starter prompts, and its description lists them', async () => {
  const kibana = fakeKibana();
  await setupAgentBuilder(CONFIG, 7801, { request: kibana.request });
  const agent = kibana.agents.get(AGENT_ID);
  for (const prompt of STARTER_PROMPTS) {
    assert.ok(agent.configuration.instructions.includes(prompt), `instructions miss: ${prompt}`);
    assert.ok(agent.description.includes(prompt), `description misses: ${prompt}`);
  }
  assert.ok(agent.description.length < 2000, 'Kibana limits the description to 2000 characters');
});

test('only the agent tools are imported: list_jobs stays out', async () => {
  const kibana = fakeKibana();
  await setupAgentBuilder(CONFIG, 7801, { request: kibana.request });
  assert.ok(!kibana.tools.has(`${TOOL_NAMESPACE}.list_jobs`));
  assert.equal(kibana.tools.size, AGENT_TOOLS.length);
});

test('running it again changes nothing but re-attaches the tools', async () => {
  const kibana = fakeKibana();
  await setupAgentBuilder(CONFIG, 7801, { request: kibana.request });
  // Someone deleted and re-imported tools in Kibana: the agent lost them.
  kibana.agents.get(AGENT_ID).configuration.tools = [{ tool_ids: [] }];

  const again = await setupAgentBuilder(CONFIG, 7801, { request: kibana.request });
  assert.equal(again.connector.action, 'reused');
  assert.equal(again.tools.created, 0);
  assert.equal(again.tools.skipped, AGENT_TOOLS.length);
  assert.equal(again.agent.action, 'updated');
  assert.equal(kibana.connectors.length, 1);
  assert.equal(kibana.agents.get(AGENT_ID).configuration.tools[0].tool_ids.length, AGENT_TOOLS.length);
});

test('a hub on another port updates the connector instead of adding one', async () => {
  const kibana = fakeKibana();
  await setupAgentBuilder(CONFIG, 7801, { request: kibana.request });
  const again = await setupAgentBuilder(CONFIG, 7802, { request: kibana.request });
  assert.equal(again.connector.action, 'updated');
  assert.equal(kibana.connectors.length, 1);
  assert.equal(kibana.connectors[0].config.serverUrl, connectorUrl(7802, CONFIG.name));
});

test('tools missing on an older hub are reported, not attached', async () => {
  const kibana = fakeKibana(AGENT_TOOLS.filter((t) => t !== 'reset_data'));
  const result = await setupAgentBuilder(CONFIG, 7801, { request: kibana.request });
  assert.deepEqual(result.tools.missingOnHub, ['reset_data']);
  assert.ok(!kibana.agents.get(AGENT_ID).configuration.tools[0].tool_ids.includes(toolId('reset_data')));
});

test('internal routes get the internal-origin header, agent routes the API version', async () => {
  const kibana = fakeKibana();
  await setupAgentBuilder(CONFIG, 7801, { request: kibana.request });
  const internal = kibana.calls.filter((c) => c.path.startsWith('/internal/'));
  assert.ok(internal.length >= 2 && internal.every((c) => c.headers?.['x-elastic-internal-origin'] === 'Kibana'));
  const agentCalls = kibana.calls.filter((c) => c.path.startsWith('/api/agent_builder/'));
  assert.ok(agentCalls.every((c) => c.headers?.['elastic-api-version'] === '2023-10-31'));
});

test('a hub Kibana cannot reach fails at the listing step, before importing anything', async () => {
  const kibana = fakeKibana();
  kibana.state.unreachableHub = true;
  await assert.rejects(() => setupAgentBuilder(CONFIG, 7801, { request: kibana.request }), /is the hub running\?.*500.*ECONNREFUSED/);
  assert.equal(kibana.tools.size, 0);
  assert.equal(kibana.agents.size, 0);
});

test('a failed tool import names the tool and the reason', async () => {
  const kibana = fakeKibana();
  kibana.state.failImport = true;
  await assert.rejects(() => setupAgentBuilder(CONFIG, 7801, { request: kibana.request }), /Importing the tools: 1 failed \(data_hub\.run_set\): boom/);
  assert.equal(kibana.agents.size, 0);
});

test('an unreachable Kibana says which step and where', async () => {
  const request: HttpRequest = async () => {
    throw new Error('connect ECONNREFUSED');
  };
  await assert.rejects(() => setupAgentBuilder(CONFIG, 7801, { request }), /Listing connectors: could not reach Kibana at http:\/\/localhost:5601/);
});
