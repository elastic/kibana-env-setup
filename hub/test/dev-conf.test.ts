import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Fs from 'node:fs';
import * as Os from 'node:os';
import * as Path from 'node:path';
import { readDevConf } from '../core/worktree.ts';

// Same defaults as dev-start.sh: everything hangs off DEV_ROOT.
const home = (conf?: string) => {
  const dir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'hub-home-'));
  if (conf !== undefined) Fs.writeFileSync(Path.join(dir, '.kibana-dev.conf'), conf);
  return dir;
};

test('no config: defaults under ~/Documents/Development', () => {
  const h = home();
  assert.deepEqual(readDevConf(h), {
    mainDir: Path.join(h, 'Documents/Development/kibana'),
    worktreeBase: Path.join(h, 'Documents/Development/worktrees'),
  });
});

test('a config with other settings only keeps the defaults', () => {
  const h = home('OBLT_CLUSTER_NAME="edge"\nES_BIND_ALL=true\n');
  assert.equal(readDevConf(h).mainDir, Path.join(h, 'Documents/Development/kibana'));
});

test('DEV_ROOT moves both defaults', () => {
  const h = home('DEV_ROOT="$HOME/code"\n');
  assert.deepEqual(readDevConf(h), {
    mainDir: Path.join(h, 'code/kibana'),
    worktreeBase: Path.join(h, 'code/worktrees'),
  });
});

test('paths may be written with $DEV_ROOT, and an explicit path wins', () => {
  const h = home('DEV_ROOT="$HOME/code"\nKIBANA_MAIN_DIR="$DEV_ROOT/kb"\nWORKTREE_BASE="/tmp/wt"\n');
  assert.deepEqual(readDevConf(h), { mainDir: Path.join(h, 'code/kb'), worktreeBase: '/tmp/wt' });
});
