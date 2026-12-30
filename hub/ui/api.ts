import type { AgentBuilderSetup } from '../core/agent-builder.ts';
import type { AgentInfo, LocationInfo, MonitorInfo, SyntheticsStatus } from '../core/synthetics.ts';
import type { TbsStatus } from '../core/tbs.ts';
import type { Job, PrerequisiteReport, ResourceItem, Scenario, StarterSet, WorktreeInfo } from '../core/types.ts';

export type { StarterSet };
export type AgentBuilderResult = AgentBuilderSetup & { nextSteps: string[] };
export type { AgentInfo, LocationInfo, MonitorInfo };
export type SyntheticsView = SyntheticsStatus & { worktree: string; nextSteps: string[] };
export type TbsView = TbsStatus & { worktree: string; nextSteps: string[] };

export interface Link {
  label: string;
  url: string;
}

export interface Worktree extends WorktreeInfo {
  kibanaUp: boolean;
  /** Left out when the hub cannot tell. */
  esUp?: boolean;
  /** Only for serverless worktrees, where ES runs in Docker. */
  dockerUp?: boolean;
}

export type { Scenario };

export type JobView = Omit<Job, 'log'> & {
  logTail: string[];
  explore?: Link[];
  nextSteps: string[];
};

export interface Recommendation {
  id: string;
  title: string;
  score: number;
}

export interface SloStatus {
  name: string;
  id: string;
  url: string;
  status: string;
  sliValue: number | null;
  errorBudgetRemaining: number | null;
  setId: string | null;
  dataAgeMinutes: number | null;
}

export interface RuleStatus {
  setId: string | null;
  name: string;
  id: string;
  url: string;
  enabled: boolean;
  activeAlerts: number | null;
  lastOutcome: string | null;
}

export interface RunResult {
  started: boolean;
  job?: JobView;
  prerequisites?: PrerequisiteReport;
  nextSteps: string[];
}

export type { ResourceItem };

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: method === 'POST' ? { 'content-type': 'application/json', 'x-hub-request': '1' } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

export const api = {
  sets: () => call<{ sets: StarterSet[]; nextSteps: string[] }>('GET', '/sets'),
  worktrees: () => call<{ worktrees: Worktree[]; nextSteps: string[] }>('GET', '/worktrees'),
  recommend: (useCase: string) =>
    call<{ recommendations: Recommendation[]; nextSteps: string[] }>('POST', '/recommend', { useCase }),
  jobs: () => call<JobView[]>('GET', '/jobs'),
  run: (setId: string, worktree: string) => call<RunResult>('POST', '/jobs', { setId, worktree }),
  stop: (jobId: string) => call<JobView>('POST', `/jobs/${encodeURIComponent(jobId)}/stop`),
  resources: (worktree: string) =>
    call<{ slos: SloStatus[]; rules: RuleStatus[]; nextSteps: string[] }>(
      'GET',
      `/resources?worktree=${encodeURIComponent(worktree)}`
    ),
  cleanup: (worktree: string) =>
    call<{ deletedRules: string[]; deletedSlos: string[]; errors: string[]; nextSteps: string[] }>(
      'POST',
      '/resources/cleanup',
      { worktree }
    ),
  synthetics: (worktree: string) =>
    call<SyntheticsView>('GET', `/synthetics?worktree=${encodeURIComponent(worktree)}`),
  tbs: (worktree: string) => call<TbsView>('GET', `/tbs?worktree=${encodeURIComponent(worktree)}`),
  scenarios: () => call<{ scenarios: Scenario[]; nextSteps: string[] }>('GET', '/scenarios'),
  breakScenario: (scenarioId: string, worktree: string) =>
    call<RunResult>('POST', '/scenarios/break', { scenarioId, worktree }),
  fixScenario: (scenarioId: string, worktree: string) =>
    call<RunResult>('POST', '/scenarios/fix', { scenarioId, worktree }),
  startServers: (worktree: string) => call<RunResult>('POST', '/servers/start', { worktree }),
  stopServers: (worktree: string) => call<RunResult>('POST', '/servers/stop', { worktree }),
  setupAgentBuilder: (worktree: string) =>
    call<AgentBuilderResult>('POST', '/agent-builder/setup', { worktree }),
  // The page asks in its own dialog (which names the sets sharing the data), so it confirms here.
  reset: (setId: string, worktree: string) =>
    call<{ deletedIndices: string[]; affectedSets: string[]; nextSteps: string[] }>('POST', '/data/reset', {
      setId,
      worktree,
      confirm: true,
    }),
};
