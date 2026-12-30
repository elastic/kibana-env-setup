import Fs from 'node:fs';
import Http from 'node:http';
import Path from 'node:path';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { createService } from './service.ts';
import type { HubDeps, HubService } from './service.ts';
import { createHubServer } from './tools.ts';

export interface StartedHub {
  url: string;
  uiUrl: string;
  port: number;
  close(): Promise<void>;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const MAX_BODY = 1024 * 1024;
const UI_DIR = Path.resolve(import.meta.dirname, '..', 'ui');

function readJson(req: Http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('Request body too large'));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve(undefined);
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function send(res: Http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function sendFile(res: Http.ServerResponse, file: string, type: string): void {
  if (!Fs.existsSync(file)) {
    return send(res, 503, { error: 'The web UI is not built yet. Run "npm run build:ui" in hub/, or start the hub with "npm start".' });
  }
  res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
  Fs.createReadStream(file).pipe(res);
}

const requireString = (value: unknown, name: string): string => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`"${name}" is required`);
  return value;
};

/** JSON API for the web UI. Same service as the MCP tools, so results are identical. */
async function handleApi(
  service: HubService,
  method: string,
  url: URL,
  req: Http.IncomingMessage,
  res: Http.ServerResponse
): Promise<void> {
  const path = url.pathname.replace(/^\/api/, '');
  const body = method === 'POST' ? ((await readJson(req)) ?? {}) : {};
  const jobMatch = path.match(/^\/jobs\/([\w-]+)(\/stop)?$/);

  if (method === 'GET' && path === '/sets') return send(res, 200, service.listSets());
  if (method === 'GET' && path === '/worktrees') return send(res, 200, await service.listWorktrees());
  // The page's Log box scrolls, so send the whole run (the runner keeps up to 300 lines). With 20,
  // the first step of a two-step set was cut off.
  if (method === 'GET' && path === '/jobs') return send(res, 200, service.listJobs(200));
  if (method === 'GET' && jobMatch && !jobMatch[2]) return send(res, 200, service.getJob(jobMatch[1], 50));
  if (method === 'GET' && path === '/resources') {
    return send(res, 200, await service.resourcesStatus(requireString(url.searchParams.get('worktree'), 'worktree')));
  }
  if (method === 'POST' && path === '/recommend') return send(res, 200, service.recommend(requireString(body.useCase, 'useCase')));
  if (method === 'POST' && path === '/prerequisites') {
    return send(res, 200, await service.checkPrerequisites(requireString(body.setId, 'setId'), requireString(body.worktree, 'worktree')));
  }
  if (method === 'POST' && path === '/jobs') {
    return send(res, 200, await service.runSet(requireString(body.setId, 'setId'), requireString(body.worktree, 'worktree')));
  }
  if (method === 'POST' && jobMatch?.[2]) return send(res, 200, service.stopJob(jobMatch[1]));
  if (method === 'POST' && path === '/resources/cleanup') {
    const setId = typeof body.setId === 'string' && body.setId ? body.setId : undefined;
    return send(res, 200, await service.cleanupResources(requireString(body.worktree, 'worktree'), setId));
  }
  if (method === 'POST' && path === '/data/reset') {
    return send(
      res,
      200,
      await service.resetData(requireString(body.setId, 'setId'), requireString(body.worktree, 'worktree'), body.confirm === true)
    );
  }
  if (method === 'GET' && path === '/synthetics') {
    return send(res, 200, await service.syntheticsStatus(requireString(url.searchParams.get('worktree'), 'worktree')));
  }
  if (method === 'GET' && path === '/tbs') {
    return send(res, 200, await service.tbsStatus(requireString(url.searchParams.get('worktree'), 'worktree')));
  }
  if (method === 'GET' && path === '/scenarios') return send(res, 200, service.listScenarios());
  if (method === 'POST' && (path === '/scenarios/break' || path === '/scenarios/fix')) {
    const scenarioId = requireString(body.scenarioId, 'scenarioId');
    const worktree = requireString(body.worktree, 'worktree');
    return send(
      res,
      200,
      path === '/scenarios/break' ? await service.breakScenario(scenarioId, worktree) : await service.fixScenario(scenarioId, worktree)
    );
  }
  if (method === 'POST' && (path === '/servers/start' || path === '/servers/stop')) {
    return send(res, 200, await service.serversAction(path === '/servers/start' ? 'start' : 'stop', requireString(body.worktree, 'worktree')));
  }
  if (method === 'POST' && path === '/agent-builder/setup') {
    return send(res, 200, await service.setupAgentBuilder(requireString(body.worktree, 'worktree')));
  }
  if (method === 'POST' && path === '/verify') {
    return send(res, 200, await service.verifySet(requireString(body.setId, 'setId'), requireString(body.worktree, 'worktree')));
  }
  return send(res, 404, { error: 'Not found' });
}

/**
 * Serves MCP at /mcp, the web UI at / and its JSON API at /api. Binds to 127.0.0.1 only.
 * The hub can start commands and delete data, so it also rejects:
 * - any Host other than localhost (DNS rebinding),
 * - any Origin other than the hub's own page (another website calling it),
 * - API writes without the x-hub-request header (a plain cross-site form can't set it).
 */
export function startHub(deps: HubDeps, port = 7801): Promise<StartedHub> {
  let listeningPort = port;
  const service = createService({ hubPort: () => listeningPort, ...deps });
  const transports = new Map<string, StreamableHTTPServerTransport>();
  let allowedHosts = new Set<string>();
  let allowedOrigins = new Set<string>();

  const server = Http.createServer(async (req, res) => {
    try {
      if (!LOOPBACK.has(req.socket.remoteAddress ?? '') || !allowedHosts.has(req.headers.host ?? '')) {
        return send(res, 403, { error: 'The data hub only accepts requests from localhost' });
      }
      const origin = req.headers.origin;
      if (origin && !allowedOrigins.has(origin)) {
        return send(res, 403, { error: 'Requests from other websites are not allowed' });
      }
      const url = new URL(req.url ?? '/', 'http://localhost');
      const method = req.method ?? 'GET';

      if (url.pathname === '/health') return send(res, 200, { ok: true });
      if (method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        return sendFile(res, Path.join(UI_DIR, 'index.html'), 'text/html; charset=utf-8');
      }
      if (method === 'GET' && url.pathname === '/app.js') {
        return sendFile(res, Path.join(UI_DIR, 'dist', 'app.js'), 'text/javascript; charset=utf-8');
      }

      if (url.pathname.startsWith('/api/')) {
        if (method !== 'GET' && req.headers['x-hub-request'] !== '1') {
          return send(res, 403, { error: 'Missing x-hub-request header' });
        }
        try {
          return await handleApi(service, method, url, req, res);
        } catch (error) {
          return send(res, 400, { error: (error as Error).message });
        }
      }

      // /mcp, or /mcp/<worktree> to tie the session to one worktree (used by Kibana's connector).
      const mcpPath = /^\/mcp(?:\/([^/]+))?\/?$/.exec(url.pathname);
      if (!mcpPath) return send(res, 404, { error: 'Not found' });

      const sessionId = req.headers['mcp-session-id'];
      const existing = typeof sessionId === 'string' ? transports.get(sessionId) : undefined;

      // A session id the hub does not know (typically after a hub restart) gets 404: the MCP spec
      // tells clients to start a new session on 404. A 400 left Kibana's connector stuck on the old one.
      if (sessionId && !existing) {
        return send(res, 404, {
          jsonrpc: '2.0',
          error: { code: -32001, message: 'Session not found (the hub restarted?). Start a new session.' },
          id: null,
        });
      }

      if (method === 'POST') {
        const body = await readJson(req);
        if (existing) return existing.handleRequest(req, res, body);
        if (sessionId || !isInitializeRequest(body)) {
          return send(res, 400, {
            jsonrpc: '2.0',
            error: { code: -32000, message: 'No valid session. Send an initialize request first.' },
            id: null,
          });
        }
        // Reject an unknown worktree at connect time, so a misconfigured connector fails its
        // first call instead of every tool call later.
        let sessionWorktree: string | undefined;
        if (mcpPath[1]) {
          try {
            sessionWorktree = service.worktreeName(decodeURIComponent(mcpPath[1]));
          } catch (error) {
            return send(res, 404, {
              jsonrpc: '2.0',
              error: { code: -32000, message: (error as Error).message },
              id: null,
            });
          }
        }
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (id) => {
            transports.set(id, transport);
          },
        });
        transport.onclose = () => {
          if (transport.sessionId) transports.delete(transport.sessionId);
        };
        await createHubServer(service, { sessionWorktree }).connect(transport);
        return transport.handleRequest(req, res, body);
      }

      if (method === 'GET' || method === 'DELETE') {
        if (!existing) return send(res, 400, { error: 'Unknown or missing mcp-session-id' });
        return existing.handleRequest(req, res);
      }

      return send(res, 405, { error: 'Method not allowed' });
    } catch (error) {
      if (!res.headersSent) send(res, 500, { error: (error as Error).message });
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const actual = (server.address() as AddressInfo).port;
      listeningPort = actual;
      allowedHosts = new Set([`localhost:${actual}`, `127.0.0.1:${actual}`]);
      allowedOrigins = new Set([`http://localhost:${actual}`, `http://127.0.0.1:${actual}`]);
      resolve({
        url: `http://localhost:${actual}/mcp`,
        uiUrl: `http://localhost:${actual}/`,
        port: actual,
        close: async () => {
          for (const transport of transports.values()) await transport.close();
          // server.close() waits for every open connection. Browsers keep connections alive, so
          // without closeAllConnections() the hub could take minutes to stop.
          await new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections();
          });
        },
      });
    });
  });
}
