import { httpRequest } from './http.ts';
import type { HttpMethod, HttpRequest } from './http.ts';
import { AGENT_ID, AGENT_NAME, HUB_NAME, TOOL_NAMESPACE } from './names.ts';
import { STARTER_PROMPTS } from './starter-prompts.ts';
import type { WorktreeConfig } from './types.ts';

/**
 * One-click Agent Builder setup: a connector to this hub, the hub's tools imported from it, and
 * an agent with exactly those tools. Running it again repairs whatever is missing (a deleted tool,
 * a changed hub port) instead of creating duplicates.
 *
 * Uses the same routes Kibana's own pages call. The tools import is an internal route
 * (/internal/agent_builder/...), so it can change between Kibana versions: every failure says
 * which step broke and what Kibana answered.
 */

/** The tools the agent gets. list_jobs and setup_agent_builder are left out on purpose. */
export const AGENT_TOOLS = [
  'synthetics_status',
  'tbs_status',
  'list_scenarios',
  'break_scenario',
  'fix_scenario',
  'recommend',
  'list_sets',
  'list_worktrees',
  'check_prerequisites',
  'run_set',
  'get_job',
  'verify_set',
  'resources_status',
  'cleanup_resources',
  'reset_data',
  'stop_job',
];

export const AGENT_DESCRIPTION = `Gets test data into your local Kibana: runs starter sets, checks their SLOs and rules, and cleans up. Not sure what to ask? Try:\n${STARTER_PROMPTS.map((p) => `- ${p}`).join('\n')}`;

export const AGENT_INSTRUCTIONS = `You help Kibana developers get test data into their local Kibana with the ${HUB_NAME} tools.
Many of them are new and do not know what to ask. If the first message is a greeting, or asks what you can do, say in two sentences what you can do and offer these example requests as a short list:
${STARTER_PROMPTS.map((p) => `- ${p}`).join('\n')}
After every tool call, tell the developer the "nextSteps" from the result, briefly and in plain words.
Never guess a worktree or a set id: leave the worktree out, and take set ids from list_sets or recommend.
Before deleting data, call reset_data without confirm, explain what would be deleted, and ask. Only call it with confirm after they agree.
Do not create SLOs or rules yourself; the tools do that.
For Synthetics monitors and private locations, call synthetics_status; for APM tail-based sampling, call tbs_status. Never guess their state.
Failure scenarios break things on purpose for testing. Only call break_scenario when the developer asks for it. Then say what they will see, where, and after how long, and that fix_scenario undoes it.`;

export interface AgentBuilderDeps {
  request?: HttpRequest;
}

export interface AgentBuilderSetup {
  worktree: string;
  connector: { id: string; name: string; serverUrl: string; action: 'created' | 'updated' | 'reused' };
  tools: { namespace: string; created: number; skipped: number; attached: number; missingOnHub: string[] };
  agent: { id: string; name: string; action: 'created' | 'updated'; tools: number };
  /** Opens a new chat with this agent (Kibana's own route: /agents/:agentId/conversations/new). */
  url: string;
}

const AGENTS_API = '/api/agent_builder/agents';
const AGENTS_HEADERS = { 'elastic-api-version': '2023-10-31' };
// Internal Kibana routes can insist on this header outside the Kibana UI.
const INTERNAL_HEADERS = { 'x-elastic-internal-origin': 'Kibana' };

export const connectorName = (worktree: string) => `${HUB_NAME}-${worktree}`;

/** The URL Kibana's connector uses. 127.0.0.1, not localhost: the hub listens on IPv4 only. */
export const connectorUrl = (hubPort: number, worktree: string) =>
  `http://127.0.0.1:${hubPort}/mcp/${encodeURIComponent(worktree)}`;

export const toolId = (name: string) => `${TOOL_NAMESPACE}.${name}`;

interface Reply {
  status: number;
  data: any;
  raw: string;
}

type Step = (
  label: string,
  method: HttpMethod,
  path: string,
  body?: unknown,
  extraHeaders?: Record<string, string>
) => Promise<Reply>;

function messageOf(data: any, raw: string): string {
  const text = data?.message ?? data?.error?.message ?? data?.error ?? raw;
  return String(typeof text === 'string' ? text : JSON.stringify(text)).slice(0, 300);
}

export async function setupAgentBuilder(
  config: WorktreeConfig,
  hubPort: number,
  { request = httpRequest }: AgentBuilderDeps = {}
): Promise<AgentBuilderSetup> {
  const call: Step = async (label, method, path, body, extraHeaders = {}) => {
    let res: Awaited<ReturnType<HttpRequest>>;
    try {
      res = await request(method, `${config.kibanaUrl}${path}`, { ...config, timeoutMs: 20_000, headers: extraHeaders }, body);
    } catch (error) {
      throw new Error(`${label}: could not reach Kibana at ${config.kibanaUrl} (${(error as Error).message}).`);
    }
    let data: any;
    try {
      data = res.body ? JSON.parse(res.body) : undefined;
    } catch {
      data = undefined;
    }
    return { status: res.status, data, raw: res.body };
  };
  const ok = (label: string, res: Reply): any => {
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`${label}: Kibana answered ${res.status}: ${messageOf(res.data, res.raw)}`);
    }
    return res.data;
  };

  // 1. Connector, one per worktree: its URL names the worktree, so the agent never has to.
  const name = connectorName(config.name);
  const serverUrl = connectorUrl(hubPort, config.name);
  const connectorConfig = { serverUrl, hasAuth: false, authType: 'none' };
  const connectors = ok('Listing connectors', await call('Listing connectors', 'GET', '/api/actions/connectors'));
  const existing = (connectors as any[]).find((c) => c.connector_type_id === '.mcp' && c.name === name);
  let connector: AgentBuilderSetup['connector'];
  if (!existing) {
    const created = ok(
      'Creating the connector',
      await call('Creating the connector', 'POST', '/api/actions/connector', {
        name,
        connector_type_id: '.mcp',
        config: connectorConfig,
        secrets: {},
      })
    );
    connector = { id: created.id, name, serverUrl, action: 'created' };
  } else if (existing.config?.serverUrl !== serverUrl || existing.config?.hasAuth !== false) {
    ok(
      'Updating the connector',
      await call('Updating the connector', 'PUT', `/api/actions/connector/${existing.id}`, {
        name,
        config: connectorConfig,
        secrets: {},
      })
    );
    connector = { id: existing.id, name, serverUrl, action: 'updated' };
  } else {
    connector = { id: existing.id, name, serverUrl, action: 'reused' };
  }

  // 2. Ask Kibana for the hub's tools through the connector: the same call the Tools page makes,
  //    and it proves Kibana can reach the hub before anything is imported.
  const listed = ok(
    'Reading the hub\'s tools through the connector (is the hub running?)',
    await call(
      'Listing MCP tools',
      'GET',
      `/internal/agent_builder/tools/_list_mcp_tools?connectorId=${encodeURIComponent(connector.id)}`,
      undefined,
      INTERNAL_HEADERS
    )
  );
  const onHub = new Map<string, string>(
    ((listed?.mcpTools ?? []) as Array<{ name: string; description?: string }>).map((t) => [t.name, t.description ?? ''])
  );
  const wanted = AGENT_TOOLS.filter((t) => onHub.has(t));
  const missingOnHub = AGENT_TOOLS.filter((t) => !onHub.has(t));

  // 3. Import them. skip_existing keeps a re-run from failing on tools that are already there.
  const imported = ok(
    'Importing the tools',
    await call(
      'Importing the tools',
      'POST',
      '/internal/agent_builder/tools/_bulk_create_mcp',
      {
        connector_id: connector.id,
        tools: wanted.map((t) => ({ name: t, description: onHub.get(t) })),
        namespace: TOOL_NAMESPACE,
        skip_existing: true,
      },
      INTERNAL_HEADERS
    )
  );
  const failed = ((imported?.results ?? []) as any[]).filter((r) => !r.success);
  if (failed.length) {
    throw new Error(
      `Importing the tools: ${failed.length} failed (${failed.map((f) => f.toolId).join(', ')}): ${messageOf(failed[0].reason, '')}`
    );
  }

  // 4. The agent. On a re-run, tools and instructions are set again: deleting and re-importing
  //    tools in Kibana silently detaches them from agents, and this puts them back.
  const toolIds = wanted.map(toolId);
  const agentBody = {
    name: AGENT_NAME,
    description: AGENT_DESCRIPTION,
    configuration: { instructions: AGENT_INSTRUCTIONS, tools: [{ tool_ids: toolIds }] },
  };
  const found = await call('Looking for the agent', 'GET', `${AGENTS_API}/${AGENT_ID}`, undefined, AGENTS_HEADERS);
  let agentAction: AgentBuilderSetup['agent']['action'];
  if (found.status === 404) {
    ok('Creating the agent', await call('Creating the agent', 'POST', AGENTS_API, { id: AGENT_ID, ...agentBody }, AGENTS_HEADERS));
    agentAction = 'created';
  } else {
    ok('Looking for the agent', found);
    ok('Updating the agent', await call('Updating the agent', 'PUT', `${AGENTS_API}/${AGENT_ID}`, agentBody, AGENTS_HEADERS));
    agentAction = 'updated';
  }

  return {
    worktree: config.name,
    connector,
    tools: {
      namespace: TOOL_NAMESPACE,
      created: imported?.summary?.created ?? 0,
      skipped: imported?.summary?.skipped ?? 0,
      attached: toolIds.length,
      missingOnHub,
    },
    agent: { id: AGENT_ID, name: AGENT_NAME, action: agentAction, tools: toolIds.length },
    url: `${config.kibanaUrl}/app/agent_builder/agents/${AGENT_ID}/conversations/new`,
  };
}
