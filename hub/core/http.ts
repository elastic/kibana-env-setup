import Http from 'node:http';
import Https from 'node:https';

export interface HttpResult {
  status: number;
  body: string;
}

export interface HttpOptions {
  username: string;
  password: string;
  timeoutMs?: number;
  headers?: Record<string, string>;
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

export type HttpRequest = (
  method: HttpMethod,
  url: string,
  options: HttpOptions,
  body?: unknown
) => Promise<HttpResult>;

export type HttpGet = (url: string, options: HttpOptions) => Promise<HttpResult>;

/**
 * Basic-auth request with an optional JSON body. TLS verification is skipped only for
 * https://localhost, where local serverless ES uses a self-signed dev certificate
 * (same rule as run-data.sh).
 */
export const httpRequest: HttpRequest = (method, url, { username, password, timeoutMs = 5000, headers = {} }, body) =>
  new Promise((resolve, reject) => {
    const target = new URL(url);
    const isLocal = target.hostname === 'localhost' || target.hostname === '127.0.0.1';
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const options = {
      method,
      auth: `${username}:${password}`,
      timeout: timeoutMs,
      headers: {
        'kbn-xsrf': 'true',
        ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
        ...headers,
      },
      ...(target.protocol === 'https:' && isLocal ? { rejectUnauthorized: false } : {}),
    };
    const lib = target.protocol === 'https:' ? Https : Http;
    const req = lib.request(target, options, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
    });
    req.on('timeout', () => req.destroy(new Error(`timed out after ${timeoutMs} ms`)));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });

export const httpGet: HttpGet = (url, options) => httpRequest('GET', url, options);
