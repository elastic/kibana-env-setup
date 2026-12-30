import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import Path from 'node:path';
import type { Job, SetStep, StarterSet, WorktreeConfig } from './types.ts';

export interface Command {
  cmd: string;
  args: string[];
  cwd: string;
}

export type CommandFor = (step: SetStep, config: WorktreeConfig) => Command;

const RUN_DATA = Path.resolve(import.meta.dirname, '..', '..', 'scripts', 'run-data.sh');

/**
 * `npm start` exports npm_config_* (and other npm_*) variables to the hub. If they
 * reach run-data.sh, nvm refuses to load ("Run unset npm_config_prefix") and the
 * step fails with `node: command not found`. Steps get the environment a terminal would.
 */
export function stepEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !/^npm_/i.test(key)));
}

const CLONE_DIR = Path.resolve(import.meta.dirname, '..', '..');
const DEV_START = Path.join(CLONE_DIR, 'dev-start.sh');

/**
 * run-data.sh must run from inside the Kibana worktree it targets. dev-start.sh (start and stop
 * of the servers) finds everything from its own folder, so it runs from the clone.
 */
export const runDataCommand: CommandFor = (step, config) =>
  step.program === 'dev-start'
    ? { cmd: 'zsh', args: [DEV_START, ...step.args], cwd: CLONE_DIR }
    : { cmd: 'zsh', args: [RUN_DATA, ...step.args], cwd: config.path };

/**
 * What Ctrl-C stops, said at the moment it happens. A hub restart ends every running job, so
 * continuous data (the SLO sets) stops without any other sign: SLOs keep their status and
 * burn-rate alerts recover. Null when nothing is running.
 */
export function shutdownNotice(jobs: Job[]): string | null {
  const running = jobs.filter((j) => j.status === 'running');
  if (running.length === 0) return null;
  const sets = [...new Set(running.map((j) => j.setId))].join(', ');
  return running.length === 1
    ? `Stopping 1 running job (${sets}): the data it writes stops. Run it again after the restart.`
    : `Stopping ${running.length} running jobs (${sets}): the data they write stops. Run them again after the restart.`;
}

export interface RunnerOptions {
  commandFor?: CommandFor;
  maxLogLines?: number;
  /** Applies to finite steps only. Long-running steps run until stopped. */
  stepTimeoutMs?: number;
  /**
   * Called once per job when its data starts flowing: when the long-running step starts,
   * or when a set with only finite steps succeeds. Not awaited by the runner.
   */
  onDataFlowing?: (job: Job, set: StarterSet, config: WorktreeConfig) => Promise<void>;
}

export class Runner {
  jobs = new Map<string, Job>();
  children = new Map<string, ChildProcess>();
  commandFor: CommandFor;
  maxLogLines: number;
  stepTimeoutMs: number;
  onDataFlowing?: RunnerOptions['onDataFlowing'];
  counter = 0;

  constructor(options: RunnerOptions = {}) {
    this.commandFor = options.commandFor ?? runDataCommand;
    this.maxLogLines = options.maxLogLines ?? 300;
    this.stepTimeoutMs = options.stepTimeoutMs ?? 15 * 60 * 1000;
    this.onDataFlowing = options.onDataFlowing;
  }

  notifyDataFlowing(job: Job, set: StarterSet, config: WorktreeConfig): void {
    if (!this.onDataFlowing) return;
    this.onDataFlowing(job, set, config).catch((error) => {
      job.resources = { status: 'failed', items: [], error: (error as Error).message };
    });
  }

  /** Returns at once. A set already running in the same worktree is returned, not started twice. */
  start(set: StarterSet, config: WorktreeConfig, scenario?: Job['scenario']): Job {
    const running = [...this.jobs.values()].find(
      (j) => j.status === 'running' && j.setId === set.id && j.worktree === config.name
    );
    if (running) return running;

    const job: Job = {
      id: `job-${++this.counter}`,
      setId: set.id,
      worktree: config.name,
      status: 'running',
      phase: 'setup',
      currentStep: 0,
      totalSteps: set.steps.length,
      stepDescription: '',
      startedAt: new Date().toISOString(),
      log: [],
      ...(scenario ? { scenario } : {}),
    };
    this.jobs.set(job.id, job);
    void this.runSteps(job, set, config);
    return job;
  }

  get(id: string): Job {
    const job = this.jobs.get(id);
    if (!job) throw new Error(`Unknown job "${id}"`);
    return job;
  }

  list(): Job[] {
    return [...this.jobs.values()];
  }

  stop(id: string): Job {
    const job = this.get(id);
    if (job.status !== 'running') return job;
    this.finish(job, 'stopped');
    const child = this.children.get(id);
    if (child?.pid) {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        child.kill('SIGTERM');
      }
    }
    return job;
  }

  stopAll(): void {
    for (const job of this.jobs.values()) this.stop(job.id);
  }

  finish(job: Job, status: Job['status'], error?: string): void {
    job.status = status;
    job.phase = 'done';
    job.endedAt = new Date().toISOString();
    if (error) job.error = error;
  }

  async runSteps(job: Job, set: StarterSet, config: WorktreeConfig): Promise<void> {
    for (const [index, step] of set.steps.entries()) {
      job.currentStep = index + 1;
      job.stepDescription = step.description;
      job.phase = step.longRunning ? 'ingesting' : 'setup';
      if (step.longRunning) this.notifyDataFlowing(job, set, config);

      const { code, error } = await this.runStep(job, step, config);
      if (job.status !== 'running') return;

      job.exitCode = code;
      if (code !== 0) {
        this.finish(job, 'failed', error ?? `Step ${index + 1} ("${step.description}") exited with code ${code}`);
        return;
      }
    }
    this.finish(job, 'succeeded');
    if (!set.steps.some((s) => s.longRunning)) this.notifyDataFlowing(job, set, config);
  }

  runStep(
    job: Job,
    step: SetStep,
    config: WorktreeConfig
  ): Promise<{ code: number | null; error?: string }> {
    return new Promise((resolve) => {
      const { cmd, args, cwd } = this.commandFor(step, config);
      const child = spawn(cmd, args, {
        cwd,
        env: stepEnv(),
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.children.set(job.id, child);

      let timedOut = false;
      const timer = step.longRunning
        ? undefined
        : setTimeout(() => {
            timedOut = true;
            try {
              process.kill(-child.pid!, 'SIGKILL');
            } catch {
              child.kill('SIGKILL');
            }
          }, this.stepTimeoutMs);

      let partial = '';
      const onData = (chunk: Buffer) => {
        const lines = (partial + chunk.toString('utf8')).split('\n');
        partial = lines.pop() ?? '';
        for (const line of lines) this.appendLog(job, line, config);
      };
      child.stdout?.on('data', onData);
      child.stderr?.on('data', onData);

      let settled = false;
      const settle = (result: { code: number | null; error?: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (partial) this.appendLog(job, partial, config);
        this.children.delete(job.id);
        resolve(result);
      };
      child.on('error', (err) => settle({ code: null, error: `Could not start ${cmd}: ${err.message}` }));
      child.on('close', (code) =>
        settle(
          timedOut
            ? { code: null, error: `Step "${step.description}" timed out after ${this.stepTimeoutMs} ms` }
            : { code }
        )
      );
    });
  }

  appendLog(job: Job, line: string, config: WorktreeConfig): void {
    // dev-start.sh colours its output for a terminal; the page's log box shows the codes as text.
    const plain = line.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
    const safe = config.password.length >= 4 ? plain.split(config.password).join('***') : plain;
    job.log.push(safe);
    if (job.log.length > this.maxLogLines) job.log.splice(0, job.log.length - this.maxLogLines);
  }
}
