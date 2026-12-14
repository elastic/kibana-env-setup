import type { SloSpec, StarterSet } from './types.ts';

/** Where data_forge writes fake_stack: plain indices kbn-data-forge-fake_stack.<component>-<YYYY-MM-01>. */
const FAKE_STACK_INDICES = 'kbn-data-forge-fake_stack.*';

/**
 * Availability SLO on fake_stack: requests below HTTP 500 out of all requests with a status code.
 * slo-healthy and slo-burning write to the same indices, so each SLO only counts events
 * labelled with its own scenario (run-data.sh passes --scenario good|bad).
 */
const fakeStackAvailabilitySlo = (setId: string, scenario: 'good' | 'bad'): SloSpec => ({
  name: `fake_stack availability (${setId})`,
  description: `Created by the Kibana data hub: requests with HTTP status below 500 out of all requests, counting only labels.scenario "${scenario}" events.`,
  indicator: {
    type: 'sli.kql.custom',
    params: {
      index: 'kbn-data-forge*',
      timestampField: '@timestamp',
      filter: `labels.scenario : "${scenario}"`,
      good: 'http.response.status_code < 500',
      total: 'http.response.status_code : *',
    },
  },
  budgetingMethod: 'occurrences',
  timeWindow: { duration: '7d', type: 'rolling' },
  // Even the good template fails ~1 in 112 admin requests with HTTP 500 (MongoDB proxy timeout),
  // so healthy data sits around 99.1%. A 99% target would flip between Healthy and Violated.
  objective: { target: 0.95 },
});

/** data_forge fake_stack: a made-up web application of five components (kbn-data-forge source). */
const fakeStack = (mode: 'good' | 'bad'): string[] => [
  'A made-up web application with five components, written as ECS logs to the kbn-data-forge* indices:',
  mode === 'good'
    ? 'admin_console: a web admin app (logins, listing customers, creating and editing users). About 1% of requests fail with HTTP 500 (MongoDB proxy timeouts), plus occasional login errors, so availability sits around 99%.'
    : 'admin_console: a web admin app where every request fails with HTTP 500 (MongoDB connection error).',
  mode === 'good'
    ? 'message_processor: a queue worker logging "Processed X messages out of Y", healthy 99% of the time.'
    : 'message_processor: a queue worker whose hosts process few or no messages ("Processed 0 messages out of 21").',
  mode === 'good' ? 'heartbeat: uptime checks against the services, passing.' : 'heartbeat: uptime checks against the services, failing.',
  mode === 'good'
    ? 'nginx_proxy: an access log line for every admin_console request, with method, status code and bytes.'
    : 'nginx_proxy: an access log line for every admin_console request, so mostly HTTP 500s.',
  'mongodb: database logs (same in good and bad mode).',
  'Timing: first backfills the last 24 hours, then keeps writing new events until the job is stopped.',
  'Good SLI candidates: HTTP status below 500 vs all requests (http.response.status_code), messages processed vs received.',
];

const SYNTHETICS_SCENARIOS = [
  'agent-offline',
  'fleet-degraded',
];

export const CATALOG: StarterSet[] = [
  {
    id: 'slo-healthy',
    title: 'SLO data, healthy services',
    tagline: 'An SLO that stays green',
    summary:
      'Continuous fake_stack logs and metrics with good events, plus a ready-made availability SLO that stays within budget.',
    contents: fakeStack('good'),
    useCases: [
      'create an SLO',
      'SLO list and details pages',
      'SLI calculation',
      'SLO dashboards and embeddables',
    ],
    tags: ['slo', 'sli', 'healthy', 'fake_stack', 'data_forge', 'logs', 'metrics'],
    requires: ['kibana'],
    steps: [
      {
        description: 'Ingest fake_stack data with the good event template',
        args: ['slo', 'good'],
        longRunning: true,
      },
    ],
    verify: {
      indexPattern: 'kbn-data-forge*',
      description: 'fake_stack documents exist in the kbn-data-forge indices',
    },
    breakFixScenarios: [],
    tryNext: [
      'Open the SLO: within a few minutes it should show as Healthy, with most of its error budget left.',
      'Compare with slo-burning to see a violated SLO and a firing burn-rate alert.',
      'Create your own SLO on the same data, e.g. on message_processor messages processed vs received.',
    ],
    explore: [
      { label: 'SLO list', path: '/app/slos' },
      { label: 'Create another SLO on this data', path: '/app/slos/create' },
    ],
    resources: {
      slo: fakeStackAvailabilitySlo('slo-healthy', 'good'),
      burnRateRule: false,
      freshness: { index: 'kbn-data-forge*', field: 'labels.scenario', value: 'good' },
    },
    dataReset: { indexPattern: FAKE_STACK_INDICES, sharedWith: ['slo-burning'] },
  },
  {
    id: 'slo-burning',
    title: 'SLO data, failing services',
    tagline: 'A burning SLO and alert',
    summary:
      'Continuous fake_stack data with bad events, plus a ready-made availability SLO and burn-rate rule, so the SLO burns its error budget and the rule fires.',
    contents: fakeStack('bad'),
    useCases: [
      'SLO burn rate alerts',
      'error budget burn down',
      'SLO breach and violated status',
      'burn rate rule and alert details',
    ],
    tags: ['slo', 'burn', 'rate', 'alert', 'rule', 'error', 'budget', 'breach', 'violated', 'bad'],
    requires: ['kibana'],
    steps: [
      {
        description: 'Ingest fake_stack data with the bad event template',
        args: ['slo', 'bad'],
        longRunning: true,
      },
    ],
    verify: {
      indexPattern: 'kbn-data-forge*',
      description: 'fake_stack documents exist in the kbn-data-forge indices',
    },
    breakFixScenarios: [],
    tryNext: [
      'Open the SLO: within a few minutes it should show as Violated, with its error budget used up.',
      'Open the burn-rate rule: after 2 to 3 minutes it should have an active alert. The Alerts page lists it too.',
      'Open the alert to see the alert details page, which is what the burn-rate rule produces.',
    ],
    explore: [
      { label: 'SLO list', path: '/app/slos' },
      { label: 'Alerts', path: '/app/observability/alerts' },
    ],
    resources: {
      slo: fakeStackAvailabilitySlo('slo-burning', 'bad'),
      burnRateRule: true,
      freshness: { index: 'kbn-data-forge*', field: 'labels.scenario', value: 'bad' },
    },
    dataReset: { indexPattern: FAKE_STACK_INDICES, sharedWith: ['slo-healthy'] },
  },
  {
    id: 'synthetics-minimal',
    title: 'Synthetics with a private location',
    tagline: 'Four monitors in Docker',
    summary:
      'A real Fleet Server and Elastic Agent in Docker, one private location, and four monitors (one per type) with mock results.',
    contents: [
      'Infrastructure: a Fleet Server and an Elastic Agent running as Docker containers, enrolled into one private location.',
      'Monitors: "Homepage — elastic.co" (HTTP, every 3 min), "PostgreSQL Primary" (TCP, 3 min), "DC Gateway — Primary" (ICMP, 5 min) and "Login Flow" (browser, 10 min).',
      'Check results: mock documents in synthetics-*, so monitors show results immediately.',
      'Caveat: mock results can show monitors Up even if the agent is unhealthy. Check agent health in Fleet.',
      'Break/fix: nine failure scenarios (agent offline, revision mismatch, Fleet degraded and more) can be injected and reverted.',
    ],
    useCases: [
      'Synthetics monitors overview',
      'private location and agent policy',
      'monitor status rule',
      'Synthetics diagnosis and health',
      'Fleet agent troubleshooting',
    ],
    tags: [
      'synthetics',
      'monitor',
      'uptime',
      'private',
      'location',
      'fleet',
      'agent',
      'http',
      'browser',
      'tcp',
      'icmp',
      'diagnosis',
    ],
    requires: ['kibana', 'docker'],
    steps: [
      {
        description:
          'Set up a private location with Fleet Server and an enrolled Agent. A re-run reuses the location with your monitors and only repairs the agent if needed (the first run pulls Docker images and can take several minutes)',
        args: ['synthetics'],
        longRunning: false,
      },
      {
        description: 'Create four monitors (one per type) with mock data',
        args: ['synthetics', 'monitors', '--minimal'],
        longRunning: false,
      },
    ],
    verify: {
      indexPattern: 'synthetics-*',
      description: 'monitor check results exist in synthetics-*',
    },
    breakFixScenarios: SYNTHETICS_SCENARIOS,
    tryNext: [
      'Open the Synthetics overview: four monitors (HTTP, TCP, ICMP, browser) with results.',
      'Check that the agent is Healthy in Fleet > Agents. Mock results can look Up even when it is not.',
      'Try a failure scenario from a terminal in the worktree: run-data synthetics break agent-offline, look at the app, then run-data synthetics fix agent-offline.',
    ],
    explore: [{ label: 'Synthetics monitors overview', path: '/app/synthetics' }],
    notes:
      'Mock results can show monitors as Up while the agent is unhealthy. Trust the agent health check, not the Up status.',
  },
  {
    id: 'apm-simple',
    title: 'APM traces, live',
    tagline: 'Three services, half failing',
    summary:
      'Live synthetic APM traces from the synthtrace simple_trace scenario: services, transactions, errors and metrics.',
    contents: [
      'Three Node.js services: synth-node-0, synth-node-1 and synth-node-2, one instance each.',
      'One transaction type per service, 360 per minute: half succeed (1 s, with an Elasticsearch query span and a custom span), half fail with a "[ResponseError] index_not_found_exception" error.',
      'App metrics every 30 seconds: memory and CPU usage.',
      'Timing: live only, written as time passes, until the job is stopped.',
      'Useful for: service inventory, error rate and latency charts, trace waterfalls, error groups.',
    ],
    useCases: [
      'APM service inventory',
      'traces and transactions',
      'service map and dependencies',
      'APM error rate and latency',
    ],
    tags: ['apm', 'trace', 'transaction', 'span', 'service', 'latency', 'synthtrace'],
    requires: ['kibana'],
    steps: [
      {
        description: 'Generate live traces with synthtrace simple_trace',
        args: ['apm'],
        longRunning: true,
      },
    ],
    verify: {
      indexPattern: 'traces-apm*',
      description: 'trace documents exist in traces-apm*',
    },
    breakFixScenarios: [],
    tryNext: [
      'Open the APM service inventory: three synth-node services, each with about half of its transactions failing.',
      'Open a service and look at its Errors tab: one error group, index_not_found_exception.',
      'Open a transaction to see a trace waterfall with an Elasticsearch span and a custom span.',
    ],
    explore: [{ label: 'APM service inventory', path: '/app/apm/services' }],
  },
  {
    id: 'apm-tbs-basic',
    title: 'APM tail-based sampling',
    tagline: 'Sampling saved and enabled',
    summary:
      'A saved, enabled tail-based sampling config with three policies. The control API behind it is still a mock, so nothing reaches a collector.',
    contents: [
      'Policy "keep-errors": keeps every trace with an error status.',
      'Policy "keep-slow": keeps traces slower than 2 seconds.',
      'Policy "sample-the-rest": keeps 10% of all other traces.',
      'Saved through the tail-sampling settings API (PUT /internal/tail_sampling), so it is enabled with policyState synced.',
      'Caveat: the control API is a mock for now. The settings page shows the config, but no sampling happens on the data.',
    ],
    useCases: ['tail-based sampling settings', 'sampling policies', 'APM settings page'],
    tags: ['apm', 'tbs', 'tail', 'sampling', 'policy', 'policies', 'trace', 'settings'],
    requires: ['kibana'],
    steps: [
      {
        description: 'Save the starter tail-based sampling config and enable it',
        args: ['tbs'],
        longRunning: false,
      },
    ],
    // Nothing is written to Elasticsearch: the step checks the API answer itself and fails on any error.
    verify: { indexPattern: '', description: 'the tail-sampling settings were saved' },
    breakFixScenarios: ['control-api-failed'],
    tryNext: [
      'Check the saved config: run-data tbs status shows it enabled with its three policies.',
      'Open the tail-sampling settings in APM: three policies, sampling on.',
      'Add apm-simple to send traces through APM; the control API is a mock, so sampling is not applied yet.',
    ],
    explore: [{ label: 'APM settings', path: '/app/apm/settings' }],
    notes:
      'Needs a Kibana with the tail-sampling routes (elastic/kibana PR 309301) and apm.managedTailSamplingEnabled: true under feature_flags.overrides in kibana.dev.yml. Without them the step stops with a 404 and says what to add.',
  },
];

export function listSets(): StarterSet[] {
  return CATALOG;
}

export function getSet(id: string): StarterSet {
  const set = CATALOG.find((s) => s.id === id);
  if (!set) {
    throw new Error(`Unknown starter set "${id}". Known sets: ${CATALOG.map((s) => s.id).join(', ')}`);
  }
  return set;
}
