import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fs from 'node:fs';
import Os from 'node:os';
import Path from 'node:path';
import { findWorktreePaths, parseKibanaDevYml, resolveWorktree, toInfo } from '../core/worktree.ts';

const LOCAL = `server:
  port: 5603
elasticsearch.hosts:
  - "http://localhost:9202"
elasticsearch.username: "kibana_system"
elasticsearch.password: "changeme"
`;

const OBLT = `server:
  port: 5601
elasticsearch:
  hosts: https://my-cluster.es.example.io:443
  username: kibana_system_user
  password: s3cret
`;

const SERVERLESS = `# Serverless: oblt
server:
  port: 5604
elasticsearch.hosts:
  - "https://localhost:9203"
`;

test('local template format', () => {
  const c = parseKibanaDevYml(LOCAL, {});
  assert.equal(c.kibanaPort, 5603);
  assert.equal(c.esHost, 'http://localhost:9202');
  assert.equal(c.isRemote, false);
  assert.equal(c.username, 'elastic');
  assert.equal(c.password, 'changeme');
});

test('oblt-cli format is remote and honours DATA_USERNAME / DATA_PASSWORD', () => {
  const plain = parseKibanaDevYml(OBLT, {});
  assert.equal(plain.esHost, 'https://my-cluster.es.example.io:443');
  assert.equal(plain.isRemote, true);
  assert.equal(plain.password, 's3cret');

  const admin = parseKibanaDevYml(OBLT, { DATA_USERNAME: 'admin', DATA_PASSWORD: 'pw' });
  assert.equal(admin.username, 'admin');
  assert.equal(admin.password, 'pw');
});

test('serverless marker switches to the elastic_serverless user', () => {
  const c = parseKibanaDevYml(SERVERLESS, {});
  assert.equal(c.isServerless, true);
  assert.equal(c.isRemote, false);
  assert.equal(c.username, 'elastic_serverless');
});

test('missing port is an error', () => {
  assert.throws(() => parseKibanaDevYml('elasticsearch.hosts:\n  - "http://localhost:9200"\n', {}), /port/);
});

test('finds worktrees from ~/.kibana-dev.conf and rejects unknown paths', () => {
  const home = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'hub-home-'));
  const main = Path.join(home, 'kibana');
  const base = Path.join(home, 'worktrees');
  const feat = Path.join(base, 'onweek', 'data-hub');
  for (const dir of [main, feat]) {
    Fs.mkdirSync(Path.join(dir, 'config'), { recursive: true });
    Fs.writeFileSync(Path.join(dir, 'config', 'kibana.dev.yml'), LOCAL);
  }
  Fs.mkdirSync(Path.join(base, 'no-config'), { recursive: true });
  Fs.writeFileSync(
    Path.join(home, '.kibana-dev.conf'),
    `KIBANA_MAIN_DIR="$HOME/kibana"\nWORKTREE_BASE="$HOME/worktrees"\n`
  );

  assert.deepEqual(findWorktreePaths(home).sort(), [feat, main].sort());
  assert.equal(resolveWorktree('data-hub', home, {}).path, feat);
  assert.equal(resolveWorktree(main, home, {}).name, 'kibana');
  assert.throws(() => resolveWorktree('/etc', home, {}), /Unknown worktree/);

  const info = toInfo(resolveWorktree('data-hub', home, {}));
  assert.equal('password' in info, false);
  assert.equal('username' in info, false);
});
