import Fs from 'node:fs';
import Os from 'node:os';
import Path from 'node:path';
import type { WorktreeConfig, WorktreeInfo } from './types.ts';

type Env = Record<string, string | undefined>;

/**
 * Mirrors the parsing in run-data.sh so the hub and the script always agree on
 * the Kibana port, ES host and data credentials for a worktree.
 */
export function parseKibanaDevYml(
  text: string,
  env: Env = process.env
): Omit<WorktreeConfig, 'name' | 'path'> {
  const port = text.match(/^ *port:\s*(\d+)/m)?.[1];
  if (!port) throw new Error('Could not read the Kibana port from kibana.dev.yml');

  const esHost = text.match(/^ *(?:- *"?|hosts: *"?)(https?:\/\/[^\s"]+)/m)?.[1];
  if (!esHost) throw new Error('Could not read the Elasticsearch host from kibana.dev.yml');

  const passwordLine = text
    .split('\n')
    .find((line) => /^ *(elasticsearch\.)?password:/.test(line) && !line.includes('kibana.password'));
  const esPassword = passwordLine?.replace(/.*password: */, '').replace(/["\s]/g, '') || 'changeme';

  const isServerless = /^# Serverless:/m.test(text);
  const isRemote = !esHost.includes('localhost') && !esHost.includes('127.0.0.1');

  const username = isServerless
    ? env.DATA_USERNAME ?? env.SERVERLESS_ES_USER ?? 'elastic_serverless'
    : env.DATA_USERNAME ?? 'elastic';
  const password = isServerless
    ? env.DATA_PASSWORD ?? env.SERVERLESS_ES_PASS ?? 'changeme'
    : env.DATA_PASSWORD ?? esPassword;

  const kibanaPort = Number(port);
  return {
    kibanaPort,
    kibanaUrl: `http://localhost:${kibanaPort}`,
    esHost,
    isRemote,
    isServerless,
    username,
    password,
  };
}

export function loadWorktree(path: string, env: Env = process.env): WorktreeConfig {
  const yml = Path.join(path, 'config', 'kibana.dev.yml');
  if (!Fs.existsSync(yml)) {
    throw new Error(`${yml} not found. Run dev-start.sh to generate it.`);
  }
  return {
    name: Path.basename(path),
    path,
    ...parseKibanaDevYml(Fs.readFileSync(yml, 'utf8'), env),
  };
}

/**
 * Reads KIBANA_MAIN_DIR and WORKTREE_BASE from ~/.kibana-dev.conf, with dev-start.sh defaults:
 * both hang off DEV_ROOT (default ~/Documents/Development), which the conf may also set.
 */
export function readDevConf(home: string = Os.homedir()): { mainDir: string; worktreeBase: string } {
  const values: Record<string, string> = {};
  const confPath = Path.join(home, '.kibana-dev.conf');
  if (Fs.existsSync(confPath)) {
    for (const line of Fs.readFileSync(confPath, 'utf8').split('\n')) {
      const match = line.match(/^\s*([A-Z_]+)=["']?([^"'#]*)["']?/);
      if (match) values[match[1]] = match[2].trim().replace(/\$\{?HOME\}?|^~/g, home);
    }
  }
  const devRoot = values.DEV_ROOT || Path.join(home, 'Documents/Development');
  const expand = (v: string | undefined) => v?.replace(/\$\{?DEV_ROOT\}?/g, devRoot);
  return {
    mainDir: expand(values.KIBANA_MAIN_DIR) || Path.join(devRoot, 'kibana'),
    worktreeBase: expand(values.WORKTREE_BASE) || Path.join(devRoot, 'worktrees'),
  };
}

function hasDevYml(dir: string): boolean {
  return Fs.existsSync(Path.join(dir, 'config', 'kibana.dev.yml'));
}

function subdirs(dir: string): string[] {
  if (!Fs.existsSync(dir)) return [];
  return Fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => Path.join(dir, entry.name));
}

/** The main checkout plus every worktree (up to two levels deep) that has a kibana.dev.yml. */
export function findWorktreePaths(home: string = Os.homedir()): string[] {
  const { mainDir, worktreeBase } = readDevConf(home);
  const found: string[] = [];
  if (hasDevYml(mainDir)) found.push(mainDir);
  for (const dir of subdirs(worktreeBase)) {
    if (hasDevYml(dir)) found.push(dir);
    else found.push(...subdirs(dir).filter(hasDevYml));
  }
  return found;
}

export function toInfo(config: WorktreeConfig): WorktreeInfo {
  const { username: _username, password: _password, ...info } = config;
  return info;
}

/**
 * Accepts a worktree name or path, but only resolves to a worktree the dev
 * environment already knows about. Arbitrary directories are rejected.
 */
export function resolveWorktree(
  nameOrPath: string,
  home: string = Os.homedir(),
  env: Env = process.env
): WorktreeConfig {
  const paths = findWorktreePaths(home);
  const wanted = Path.resolve(nameOrPath);
  const match = paths.find((p) => Path.resolve(p) === wanted || Path.basename(p) === nameOrPath);
  if (!match) {
    const known = paths.map((p) => Path.basename(p)).join(', ') || 'none found';
    throw new Error(`Unknown worktree "${nameOrPath}". Known worktrees: ${known}`);
  }
  return loadWorktree(match, env);
}
