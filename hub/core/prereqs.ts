import { execFile } from 'node:child_process';
import { httpGet } from './http.ts';
import type {
  PrerequisiteCheck,
  PrerequisiteReport,
  Requirement,
  StarterSet,
  WorktreeConfig,
} from './types.ts';

type ProbeResult = Omit<PrerequisiteCheck, 'requirement'>;

export interface Probes {
  kibana(config: WorktreeConfig): Promise<ProbeResult>;
  docker(): Promise<ProbeResult>;
  /** Optional: only the worktree status on the page uses it. */
  es?(config: WorktreeConfig): Promise<ProbeResult>;
}

export const defaultProbes: Probes = {
  /** Any answer from ES counts as up, even 401: the question is whether the process is there. */
  async es(config) {
    try {
      const { status } = await httpGet(config.esHost, { ...config, timeoutMs: 3000 });
      return status < 500
        ? { ok: true, detail: 'Elasticsearch is answering' }
        : { ok: false, detail: `Elasticsearch answered ${status}, still starting?` };
    } catch (error) {
      return { ok: false, detail: `Elasticsearch is not reachable (${(error as Error).message})` };
    }
  },

  async kibana(config) {
    const url = `${config.kibanaUrl}/api/status`;
    try {
      const { status } = await httpGet(url, config);
      if (status === 200) return { ok: true, detail: `Kibana is ready on port ${config.kibanaPort}` };
      if (status === 401) {
        return {
          ok: false,
          detail: `Kibana on port ${config.kibanaPort} rejected user "${config.username}" (401). On oblt-cli clusters set DATA_USERNAME and DATA_PASSWORD.`,
        };
      }
      return { ok: false, detail: `Kibana on port ${config.kibanaPort} answered ${status}, still starting?` };
    } catch (error) {
      return {
        ok: false,
        detail: `Kibana is not reachable on port ${config.kibanaPort} (${(error as Error).message}). Start it with dev-start.sh.`,
      };
    }
  },

  docker() {
    return new Promise((resolve) => {
      execFile('docker', ['info'], { timeout: 8000 }, (error) => {
        resolve(
          error
            ? { ok: false, detail: 'Docker is not running or not installed. Start Docker Desktop or Rancher Desktop.' }
            : { ok: true, detail: 'Docker daemon is running' }
        );
      });
    });
  },
};

async function check(
  requirement: Requirement,
  config: WorktreeConfig,
  probes: Probes
): Promise<ProbeResult> {
  switch (requirement) {
    case 'kibana':
      return probes.kibana(config);
    case 'docker':
      return probes.docker();
    case 'stateful':
      return config.isServerless
        ? {
            ok: false,
            detail: 'This worktree runs serverless. This set needs a stateful worktree (no --serverless).',
          }
        : { ok: true, detail: 'Worktree is stateful' };
  }
}

/**
 * Run before every set. run-data.sh waits for Kibana forever, so a set must
 * never start against an environment that is not ready.
 */
export async function checkPrerequisites(
  set: StarterSet,
  config: WorktreeConfig,
  probes: Probes = defaultProbes
): Promise<PrerequisiteReport> {
  const checks = await Promise.all(
    set.requires.map(async (requirement) => ({
      requirement,
      ...(await check(requirement, config, probes)),
    }))
  );
  return { ready: checks.every((c) => c.ok), checks };
}
