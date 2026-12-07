export type Requirement = 'kibana' | 'docker' | 'stateful';

export interface SetStep {
  description: string;
  /**
   * Arguments passed to run-data.sh. They are fixed in the catalog, so a caller
   * (UI, agent) can pick a set but can never supply its own command.
   */
  args: string[];
  /** true: the command keeps ingesting until it is stopped. Must be the last step. */
  longRunning: boolean;
}

export interface StarterSet {
  id: string;
  title: string;
  summary: string;
  /** What the generated data actually contains, in plain words, so nobody has to read generator code. */
  contents: string[];
  /** Phrases a developer might use to describe what they are testing. */
  useCases: string[];
  tags: string[];
  requires: Requirement[];
  steps: SetStep[];
  verify: {
    indexPattern: string;
    description: string;
  };
  /** `run-data synthetics break|fix <scenario>` ids that apply to this set. */
  breakFixScenarios: string[];
  /** Kibana pages worth opening once the data is in. Paths are relative to the Kibana URL. */
  explore: Array<{ label: string; path: string }>;
  notes?: string;
}

export interface WorktreeConfig {
  name: string;
  path: string;
  kibanaPort: number;
  kibanaUrl: string;
  esHost: string;
  isRemote: boolean;
  isServerless: boolean;
  username: string;
  password: string;
}

/** WorktreeConfig without credentials: the only shape that leaves the process. */
export type WorktreeInfo = Omit<WorktreeConfig, 'username' | 'password'>;

export interface PrerequisiteCheck {
  requirement: Requirement;
  ok: boolean;
  detail: string;
}

export interface PrerequisiteReport {
  ready: boolean;
  checks: PrerequisiteCheck[];
}

export type JobStatus = 'running' | 'succeeded' | 'failed' | 'stopped';

export interface Job {
  id: string;
  setId: string;
  worktree: string;
  status: JobStatus;
  /** setup: finite steps are running. ingesting: the long-running step is live. */
  phase: 'setup' | 'ingesting' | 'done';
  currentStep: number;
  totalSteps: number;
  stepDescription: string;
  startedAt: string;
  endedAt?: string;
  exitCode?: number | null;
  error?: string;
  log: string[];
}
