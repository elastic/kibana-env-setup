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
}

export type HttpGet = (url: string, options: HttpOptions) => Promise<HttpResult>;

/**
 * GET with basic auth. TLS verification is skipped only for https://localhost,
 * where local serverless ES uses a self-signed dev certificate (same rule as run-data.sh).
 */
export const httpGet: HttpGet = (url, { username, password, timeoutMs = 5000 }) =>
  new Promise((resolve, reject) => {
    const target = new URL(url);
    const isLocal = target.hostname === 'localhost' || target.hostname === '127.0.0.1';
    const options = {
      auth: `${username}:${password}`,
      timeout: timeoutMs,
      headers: { 'kbn-xsrf': 'true' },
      ...(target.protocol === 'https:' && isLocal ? { rejectUnauthorized: false } : {}),
    };
    const lib = target.protocol === 'https:' ? Https : Http;
    const req = lib.get(target, options, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('timeout', () => req.destroy(new Error(`timed out after ${timeoutMs} ms`)));
    req.on('error', reject);
  });
