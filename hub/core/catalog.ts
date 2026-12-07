import type { SloSpec, StarterSet } from './types.ts';

/** Availability SLO on fake_stack: requests below HTTP 500 out of all requests with a status code. */
const fakeStackAvailabilitySlo = (setId: string): SloSpec => ({
  name: `fake_stack availability (${setId})`,
  description: 'Created by the Kibana data hub: requests with HTTP status below 500 out of all requests.',
  indicator: {
    type: 'sli.kql.custom',
    params: {
      index: 'kbn-data-forge*',
      timestampField: '@timestamp',
      filter: '',
      good: 'http.response.status_code < 500',
      total: 'http.response.status_code : *',
    },
  },
  budgetingMethod: 'occurrences',
  timeWindow: { duration: '7d', type: 'rolling' },
  objective: { target: 0.99 },
});

/** data_forge fake_stack: a made-up web application of five components (kbn-data-forge source). */
const fakeStack = (mode: 'good' | 'bad'): string[] => [
  'A made-up web application with five components, written as ECS logs to the kbn-data-forge* indices:',
  mode === 'good'
    ? 'admin_console: a web admin app (logins, listing customers, creating and editing users), mostly successful with rare login errors and MongoDB timeouts.'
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
  'revision-mismatch',
  'zero-data',
  'fleet-degraded',
  'orphaned-data',
  'policy-disabled',
  'orphaned-policy',
  'agent-unenrolled',
  'service-disabled',
];

export const CATALOG: StarterSet[] = [
  {
    id: 'slo-healthy',
    title: 'SLO data, healthy services',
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
    explore: [
      { label: 'SLO list', path: '/app/slos' },
      { label: 'Create another SLO on this data', path: '/app/slos/create' },
    ],
    resources: { slo: fakeStackAvailabilitySlo('slo-healthy'), burnRateRule: false },
  },
  {
    id: 'slo-burning',
    title: 'SLO data, failing services',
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
    explore: [
      { label: 'SLO list', path: '/app/slos' },
      { label: 'Alerts', path: '/app/observability/alerts' },
    ],
    resources: { slo: fakeStackAvailabilitySlo('slo-burning'), burnRateRule: true },
  },
  {
    id: 'synthetics-minimal',
    title: 'Synthetics with a private location',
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
    requires: ['kibana', 'docker', 'stateful'],
    steps: [
      {
        description: 'Create a private location with Fleet Server and an enrolled Agent',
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
    explore: [{ label: 'Synthetics monitors overview', path: '/app/synthetics' }],
    notes:
      'Mock results can show monitors as Up while the agent is unhealthy. Trust the agent health check, not the Up status.',
  },
  {
    id: 'apm-simple',
    title: 'APM traces, live',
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
    tags: ['apm', 'trace', 'transaction', 'span', 'service', 'latency', 'synthtrace', 'tbs', 'sampling'],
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
    explore: [{ label: 'APM service inventory', path: '/app/apm/services' }],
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
