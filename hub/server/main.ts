import { provisionForJob } from '../core/resources.ts';
import { Runner, shutdownNotice } from '../core/runner.ts';
import { startHub } from './app.ts';

const port = Number(process.env.HUB_PORT ?? 7801);
const runner = new Runner({ onDataFlowing: (job, set, config) => provisionForJob(job, set, config) });
const hub = await startHub({ runner }, port);

console.log(`Kibana data hub`);
console.log(`  Web UI:       ${hub.uiUrl}`);
console.log(`  MCP endpoint: ${hub.url}`);
console.log(`  For one worktree (Kibana's MCP connector): ${hub.url}/<worktree>`);
console.log('Listening on localhost only. Ctrl-C stops the hub and any running ingestion.');

const FORCE_EXIT_MS = 5000;
let stopping = false;

const shutdown = async () => {
  // A second Ctrl-C (or a signal while stopping) exits at once instead of stacking another close().
  if (stopping) process.exit(1);
  stopping = true;
  console.log('Stopping the hub and any running ingestion... (press Ctrl-C again to force)');
  setTimeout(() => {
    console.log(`Shutdown took more than ${FORCE_EXIT_MS / 1000}s, exiting anyway.`);
    process.exit(1);
  }, FORCE_EXIT_MS).unref();
  const notice = shutdownNotice(runner.list());
  if (notice) console.log(notice);
  runner.stopAll();
  await hub.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
