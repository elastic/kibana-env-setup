import Http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { createHubServer } from './tools.ts';
import type { HubDeps } from './tools.ts';

export interface StartedHub {
  url: string;
  port: number;
  close(): Promise<void>;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const MAX_BODY = 1024 * 1024;

function readJson(req: Http.IncomingMessage): Promise<unknown> {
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
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

/**
 * Serves MCP at /mcp. Binds to 127.0.0.1 only and rejects any request whose
 * Host is not localhost: run_set executes local commands, so the hub must not
 * be reachable from the network or from a DNS-rebinding web page.
 */
export function startHub(deps: HubDeps, port = 7801): Promise<StartedHub> {
  const transports = new Map<string, StreamableHTTPServerTransport>();
  let allowedHosts = new Set<string>();

  const server = Http.createServer(async (req, res) => {
    try {
      if (!LOOPBACK.has(req.socket.remoteAddress ?? '') || !allowedHosts.has(req.headers.host ?? '')) {
        return send(res, 403, { error: 'The data hub only accepts requests from localhost' });
      }
      const url = new URL(req.url ?? '/', 'http://localhost');

      if (url.pathname === '/health') return send(res, 200, { ok: true });
      if (url.pathname !== '/mcp') return send(res, 404, { error: 'Not found' });

      const sessionId = req.headers['mcp-session-id'];
      const existing = typeof sessionId === 'string' ? transports.get(sessionId) : undefined;

      if (req.method === 'POST') {
        const body = await readJson(req);
        if (existing) return existing.handleRequest(req, res, body);
        if (sessionId || !isInitializeRequest(body)) {
          return send(res, 400, {
            jsonrpc: '2.0',
            error: { code: -32000, message: 'No valid session. Send an initialize request first.' },
            id: null,
          });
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
        await createHubServer(deps).connect(transport);
        return transport.handleRequest(req, res, body);
      }

      if (req.method === 'GET' || req.method === 'DELETE') {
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
      allowedHosts = new Set([`localhost:${actual}`, `127.0.0.1:${actual}`]);
      resolve({
        url: `http://localhost:${actual}/mcp`,
        port: actual,
        close: async () => {
          for (const transport of transports.values()) await transport.close();
          await new Promise<void>((done) => server.close(() => done()));
        },
      });
    });
  });
}
