export type Requirement = 'kibana' | 'docker' | 'stateful';

export interface SetStep {
  description: string;
  /**
   * Arguments passed to run-data.sh. They are fixed in the catalog, so a caller
   * (UI, agent) can pick a set but can never supply its own command.
   */
  args: string[];
  /** Which script gets the arguments. Defaults to run-data.sh; only the hub itself sets 'dev-start'. */
  program?: 'run-data' | 'dev-start';
  /** true: the command keeps ingesting until it is stopped. Must be the last step. */
  longRunning: boolean;
}

export interface StarterSet {
  id: string;
  title: string;
  /** Five words or fewer: the one line the page shows next to the title. Details live in `summary`. */
  tagline: string;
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
  /** What to try once the set is ready, in plain words for someone new to the area. */
  tryNext: string[];
  /** Kibana pages worth opening once the data is in. Paths are relative to the Kibana URL. */
  explore: Array<{ label: string; path: string }>;
  /**
   * Indices reset_data may delete for this set. Plain indices only, deleted by exact name.
   * sharedWith: other sets writing to the same indices, which lose their data too.
   */
  dataReset?: { indexPattern: string; sharedWith: string[] };
  /** Kibana objects created once data flows, so the scenario is ready to use. Tagged data-hub. */
  resources?: {
    slo: SloSpec;
    burnRateRule: boolean;
    /**
     * Where this set's own events land, to tell whether data is still arriving (newest @timestamp).
     * A burn-rate alert recovers when data stops, while the SLO keeps its status: this is how the
     * hub notices. field/value is a match query, the ES form of the SLO's KQL filter.
     */
    freshness?: { index: string; field: string; value: string };
  };
  notes?: string;
}

/** Body for POST /api/observability/slos (without tags; the hub adds its own). */
export interface SloSpec {
  name: string;
  description: string;
  indicator: { type: string; params: Record<string, unknown> };
  budgetingMethod: 'occurrences' | 'timeslices';
  timeWindow: { duration: string; type: 'rolling' | 'calendarAligned' };
  objective: { target: number };
}

/**
 * A failure you can inject into a running set and undo again (`run-data synthetics break|fix <id>`).
 * Each one is described in plain words, so nobody has to read the script to know what it does.
 */
export interface Scenario {
  /** The id run-data.sh knows. */
  id: string;
  /** Which run-data.sh command runs it: `run-data <command> break|fix <id>`. Defaults to synthetics. */
  command?: 'synthetics' | 'tbs';
  title: string;
  /** The set that has to be running first. */
  setId: string;
  /** What Break does, in plain words. */
  breaks: string;
  /** What you should observe afterwards. */
  youWillSee: string[];
  /** How long until it shows up in Kibana. */
  /** A few words for the page row, for example "Stops the agent container". */
  summary: string;
  visibleAfter: string;
  /** Minutes until Break shows in Kibana; the page counts down to it. */
  visibleAfterMinutes: number;
  /** What the page says while waiting after Break and after Fix. */
  waiting: { break: string; fix: string };
  /** Pages worth opening. Paths are relative to the Kibana URL. */
  lookAt: Array<{ label: string; path: string }>;
  /** What Fix does, in plain words. */
  fixes: string;
  requires: Requirement[];
  /** Things the script does that surprise people. Shown on the card. */
  caveats?: string[];
}

export interface ResourceItem {
  kind: 'slo' | 'rule';
  id: string;
  name: string;
  url: string;
  /** true when an object created by an earlier run was found and reused. */
  reused: boolean;
}

export interface JobResources {
  status: 'waiting' | 'creating' | 'created' | 'failed' | 'skipped';
  items: ResourceItem[];
  error?: string;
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
  /** Present for sets with resources: progress of creating the SLO and rule. */
  resources?: JobResources;
  /** Present when this job breaks or fixes a scenario instead of ingesting a set. */
  scenario?: { id: string; action: 'break' | 'fix' };
}
