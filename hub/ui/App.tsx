import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EuiButtonEmpty,
  EuiCallOut,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiGlobalToastList,
  EuiPageTemplate,
  EuiSelect,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import type { EuiGlobalToastListToast as Toast } from '@elastic/eui';
import { api } from './api.ts';
import type {
  AgentBuilderResult,
  JobView,
  Recommendation,
  RuleStatus,
  Scenario,
  SloStatus,
  StarterSet,
  SyntheticsView,
  TbsView,
  Worktree,
} from './api.ts';
import { scenarioState } from '../core/scenarios.ts';
import { isServersSetId, serversActivity } from '../core/servers.ts';
import { AgentBuilderPanel } from './components/AgentBuilderPanel.tsx';
import { GET_STARTED_SETS, GetStarted, type GetStartedStep } from './components/GetStarted.tsx';
import { JobPanel } from './components/JobPanel.tsx';
import { NextSteps } from './components/NextSteps.tsx';
import { ResourcesPanel } from './components/ResourcesPanel.tsx';
import { RowList } from './components/Row.tsx';
import { ScenarioCard } from './components/ScenarioCard.tsx';
import { ServersMenu } from './components/ServersMenu.tsx';
import { SetRow } from './components/SetRow.tsx';
import { SyntheticsPanel } from './components/SyntheticsPanel.tsx';

const JOB_POLL_MS = 3000;
const SLOW_POLL_MS = 15000;

/** One question per tab: what can I load, what can I break, is it working, how do I ask. */
const TABS = [
  { id: 'data', label: 'Get data' },
  { id: 'break', label: 'Break and fix' },
  { id: 'status', label: 'Status' },
  { id: 'chat', label: 'Chat in Kibana' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const tabFromHash = (): TabId => {
  const id = window.location.hash.slice(1);
  return TABS.some((t) => t.id === id) ? (id as TabId) : 'data';
};

// Browser storage can be missing or throw (private windows): the page works without it.
const DISMISS_KEY = 'hub.getStarted.dismissed';
const readDismissed = () => {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
};
const writeDismissed = () => {
  try {
    localStorage.setItem(DISMISS_KEY, '1');
  } catch {
    /* fine */
  }
};

export function App() {
  const [tab, setTab] = useState<TabId>(tabFromHash);
  const [sets, setSets] = useState<StarterSet[]>([]);
  const [worktrees, setWorktrees] = useState<Worktree[]>([]);
  const [worktreeSteps, setWorktreeSteps] = useState<string[]>([]);
  const [selected, setSelected] = useState<string>('');
  const [useCase, setUseCase] = useState('');
  const [recommendations, setRecommendations] = useState<Recommendation[] | null>(null);
  const [adviceSteps, setAdviceSteps] = useState<string[]>([]);
  const [jobs, setJobs] = useState<JobView[]>([]);
  const [jobsOpen, setJobsOpen] = useState(false);
  const [resources, setResources] = useState<{ slos: SloStatus[]; rules: RuleStatus[]; nextSteps: string[] }>({
    slos: [],
    rules: [],
    nextSteps: [],
  });
  const [synthetics, setSynthetics] = useState<SyntheticsView>();
  const [tbs, setTbs] = useState<TbsView>();
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [agentSetup, setAgentSetup] = useState<AgentBuilderResult>();
  const [getStarted, setGetStarted] = useState<GetStartedStep[]>();
  const [getStartedDismissed, setGetStartedDismissed] = useState(readDismissed);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [toasts, setToasts] = useState<Toast[]>([]);

  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const selectTab = (id: TabId) => {
    setTab(id);
    window.history.replaceState(null, '', `#${id}`);
  };

  const toast = useCallback((title: string, color: Toast['color'], text?: string) => {
    setToasts((t) => [...t, { id: `${Date.now()}-${Math.random()}`, title, color, text }]);
  }, []);

  const withBusy = useCallback(
    async (key: string, fn: () => Promise<void>) => {
      setBusy((b) => ({ ...b, [key]: true }));
      try {
        await fn();
      } catch (error) {
        toast('Something went wrong', 'danger', (error as Error).message);
      } finally {
        setBusy((b) => ({ ...b, [key]: false }));
      }
    },
    [toast]
  );

  const current = worktrees.find((w) => w.name === selected);

  const loadWorktrees = useCallback(async () => {
    const result = await api.worktrees();
    setWorktrees(result.worktrees);
    setWorktreeSteps(result.nextSteps);
    setSelected((sel) => {
      if (sel && result.worktrees.some((w) => w.name === sel)) return sel;
      return (result.worktrees.find((w) => w.kibanaUp) ?? result.worktrees[0])?.name ?? '';
    });
  }, []);

  const loadJobs = useCallback(async () => setJobs(await api.jobs()), []);

  const loadResources = useCallback(async () => {
    if (!current?.kibanaUp) return setResources({ slos: [], rules: [], nextSteps: [] });
    setResources(await api.resources(current.name));
  }, [current?.name, current?.kibanaUp]);

  const loadSynthetics = useCallback(async () => {
    if (!current?.kibanaUp) return setSynthetics(undefined);
    setSynthetics(await api.synthetics(current.name));
  }, [current?.name, current?.kibanaUp]);

  useEffect(() => {
    api.sets().then((r) => setSets(r.sets)).catch((e) => toast('Could not load the starter sets', 'danger', e.message));
    api
      .scenarios()
      .then((r) => setScenarios(r.scenarios))
      .catch((e) => toast('Could not load the failure scenarios', 'danger', e.message));
    loadWorktrees().catch((e) => toast('Could not list worktrees', 'danger', e.message));
    const slow = setInterval(() => loadWorktrees().catch(() => {}), SLOW_POLL_MS);
    return () => clearInterval(slow);
  }, [loadWorktrees, toast]);

  useEffect(() => {
    loadJobs().catch(() => {});
    const timer = setInterval(() => loadJobs().catch(() => {}), JOB_POLL_MS);
    return () => clearInterval(timer);
  }, [loadJobs]);

  useEffect(() => {
    loadResources().catch(() => {});
    const timer = setInterval(() => loadResources().catch(() => {}), SLOW_POLL_MS);
    return () => clearInterval(timer);
  }, [loadResources]);

  useEffect(() => {
    loadSynthetics().catch(() => {});
    const timer = setInterval(() => loadSynthetics().catch(() => {}), SLOW_POLL_MS);
    return () => clearInterval(timer);
  }, [loadSynthetics]);

  const loadTbs = useCallback(async () => {
    if (!current?.kibanaUp) return setTbs(undefined);
    setTbs(await api.tbs(current.name));
  }, [current?.name, current?.kibanaUp]);

  useEffect(() => {
    loadTbs().catch(() => setTbs(undefined));
    const timer = setInterval(() => loadTbs().catch(() => setTbs(undefined)), SLOW_POLL_MS);
    return () => clearInterval(timer);
  }, [loadTbs]);

  // Results belong to one worktree: switching clears what was shown for another.
  useEffect(() => setGetStarted(undefined), [selected]);

  const recommended = useMemo(() => new Set((recommendations ?? []).slice(0, 1).map((r) => r.id)), [recommendations]);
  const runningKey = (setId: string) => `${setId}@${selected}`;
  const isRunning = (setId: string) =>
    jobs.some((j) => j.setId === setId && j.worktree === selected && j.status === 'running');
  const setTitle = (id: string) => sets.find((s) => s.id === id)?.title ?? id;
  const jobTitle = (job: JobView) =>
    isServersSetId(job.setId)
      ? job.setId === 'servers:start'
        ? 'Start Kibana and ES'
        : 'Stop Kibana and ES'
      : job.scenario
      ? `${job.scenario.action === 'break' ? 'Break' : 'Fix'}: ${scenarios.find((s) => s.id === job.scenario!.id)?.title ?? job.scenario.id}`
      : setTitle(job.setId);
  const runningJobs = jobs.filter((j) => j.status === 'running').length;
  const serversWorking =
    Boolean(busy.servers) || jobs.some((j) => j.status === 'running' && isServersSetId(j.setId) && j.worktree === selected);

  const serversAction = (action: 'start' | 'stop') =>
    withBusy('servers', async () => {
      const result = action === 'start' ? await api.startServers(selected) : await api.stopServers(selected);
      toast(
        result.started ? (action === 'start' ? 'Starting Kibana and ES' : 'Stopping Kibana and ES') : 'Could not start',
        result.started ? 'success' : 'warning',
        result.nextSteps.join(' ')
      );
      await loadJobs();
    });

  // What the servers are doing: a start, restart or stop running, or Kibana still coming up after a launch.
  const activity = current ? serversActivity(jobs, current.name, current.kibanaUp) : undefined;
  /** For the worktree list: what is going on, or "down". Nothing for a worktree that is up and idle. */
  const stateTag = (w: Worktree) => {
    const a = serversActivity(jobs, w.name, w.kibanaUp);
    return a ? ` (${a})` : w.kibanaUp ? '' : ' (down)';
  };

  // While a start or stop runs, or Kibana is coming up, check the status more often than every 15 s.
  const fastStatus = serversWorking || Boolean(activity);
  useEffect(() => {
    if (!fastStatus) return;
    const timer = setInterval(() => loadWorktrees().catch(() => {}), JOB_POLL_MS);
    return () => clearInterval(timer);
  }, [fastStatus, loadWorktrees]);

  const runScenario = (scenario: Scenario, action: 'break' | 'fix') =>
    withBusy(`scenario-${scenario.id}`, async () => {
      const result =
        action === 'break' ? await api.breakScenario(scenario.id, selected) : await api.fixScenario(scenario.id, selected);
      toast(
        result.started ? `${scenario.title}: ${action} started` : `${scenario.title} could not ${action}`,
        result.started ? 'success' : 'warning',
        result.nextSteps.join(' ')
      );
      await loadJobs();
    });

  const run = (setId: string) =>
    withBusy(runningKey(setId), async () => {
      const result = await api.run(setId, selected);
      if (!result.started) {
        toast(`${setTitle(setId)} could not start`, 'warning', result.nextSteps.join(' '));
      } else {
        toast(`${setTitle(setId)} started`, 'success', result.nextSteps[0]);
      }
      await loadJobs();
    });

  const askAdvisor = () =>
    withBusy('recommend', async () => {
      const result = await api.recommend(useCase);
      setRecommendations(result.recommendations);
      setAdviceSteps(result.nextSteps);
    });

  const setupAgent = () =>
    withBusy('agentBuilder', async () => {
      if (!current) return;
      const result = await api.setupAgentBuilder(current.name);
      setAgentSetup(result);
      toast(
        'Agent is up to date',
        'success',
        `${result.tools.attached} tools attached (${result.tools.created} new), connector ${result.connector.action}, agent ${result.agent.action}.`,
      );
    });

  /** Both SLO sets, then the Kibana chat. Each step reuses what is already running or set up. */
  const startGetStarted = async () => {
    if (!current) return;
    const worktree = current.name;
    const steps: GetStartedStep[] = [
      ...GET_STARTED_SETS.map((id) => ({ label: id, status: 'pending' as const })),
      { label: 'Kibana chat', status: 'pending' },
    ];
    const update = (i: number, status: GetStartedStep['status']) => {
      steps[i] = { ...steps[i], status };
      setGetStarted([...steps]);
    };
    setGetStarted([...steps]);
    try {
      for (const [i, setId] of GET_STARTED_SETS.entries()) {
        update(i, 'running');
        if (!isRunning(setId)) {
          const result = await api.run(setId, worktree);
          if (!result.started) {
            update(i, 'failed');
            toast(`${setId} could not start`, 'warning', result.nextSteps.join(' '));
            return;
          }
        }
        update(i, 'done');
      }
      await loadJobs();
      const chat = GET_STARTED_SETS.length;
      update(chat, 'running');
      setAgentSetup(await api.setupAgentBuilder(worktree));
      update(chat, 'done');
    } catch (error) {
      const i = steps.findIndex((s) => s.status === 'running');
      if (i >= 0) update(i, 'failed');
      toast('Get started stopped', 'danger', (error as Error).message);
    }
  };

  const disabledReason = !current
    ? 'Pick a worktree first.'
    : !current.kibanaUp
      ? `Kibana is not running in ${current.name}. Start it from the status menu at the top right of this page.`
      : undefined;

  const agentResult = agentSetup?.worktree === current?.name ? agentSetup : undefined;
  const syntheticsHere = synthetics?.worktree === current?.name ? synthetics : undefined;
  const tbsHere = tbs?.worktree === current?.name ? tbs : undefined;

  return (
    <EuiPageTemplate restrictWidth={1100} panelled={false}>
      <EuiPageTemplate.Header
        iconType="logoObservability"
        pageTitle="Kibana data hub"
        tabs={TABS.map((t) => ({ label: t.label, isSelected: tab === t.id, onClick: () => selectTab(t.id) }))}
        rightSideItems={[
          <EuiButtonEmpty key="jobs" size="s" iconType="clock" onClick={() => setJobsOpen(true)}>
            {/* The count is running jobs only, so say so: a bare number reads as the total. */}
            {runningJobs > 0 ? `Jobs · ${runningJobs} running` : 'Jobs'}
          </EuiButtonEmpty>,
          current ? (
            <ServersMenu
              key="kibana"
              worktree={current}
              working={serversWorking}
              activity={activity}
              onStart={() => serversAction('start')}
              onStop={() => serversAction('stop')}
            />
          ) : (
            <span key="kibana" />
          ),
          <EuiSelect
            key="wt"
            compressed
            aria-label="Kibana worktree"
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            options={worktrees.map((w) => ({
              value: w.name,
              text: `${w.name} :${w.kibanaPort}${stateTag(w)}${w.isRemote ? ' · remote' : ''}${w.isServerless ? ' · serverless' : ''}`,
            }))}
          />,
        ]}
      />

      <EuiPageTemplate.Section>
        {!worktrees.some((w) => w.kibanaUp) && worktrees.length > 0 && (
          <>
            <EuiCallOut size="s" title="No Kibana is running" color="warning" iconType="warning">
              <NextSteps steps={worktreeSteps} />
            </EuiCallOut>
            <EuiSpacer size="m" />
          </>
        )}

        {tab === 'data' && (
          <>
            {!getStartedDismissed && (
              <>
                <GetStarted
                  steps={getStarted}
                  chatUrl={agentResult?.url}
                  disabledReason={disabledReason}
                  onStart={startGetStarted}
                  onDismiss={() => {
                    writeDismissed();
                    setGetStartedDismissed(true);
                  }}
                />
                <EuiSpacer size="m" />
              </>
            )}
            <EuiFieldSearch
              fullWidth
              placeholder="What are you working on? Try “SLO burn rate alerts”"
              value={useCase}
              isLoading={busy.recommend}
              onChange={(e) => {
                setUseCase(e.target.value);
                if (!e.target.value) setRecommendations(null);
              }}
              onSearch={(value) => {
                if (value.trim().length >= 3) askAdvisor();
              }}
              aria-label="Describe what you are working on"
            />
            {recommendations && recommendations.length === 0 && (
              <>
                <EuiSpacer size="s" />
                <EuiCallOut size="s" color="warning" iconType="info" title="No starter set fits that description">
                  <NextSteps steps={adviceSteps} />
                </EuiCallOut>
              </>
            )}
            <RowList title="Starter sets">
              {sets.map((set) => (
                <SetRow
                  key={set.id}
                  set={set}
                  recommended={recommended.has(set.id)}
                  disabledReason={disabledReason}
                  running={Boolean(busy[runningKey(set.id)]) || isRunning(set.id)}
                  onRun={() => run(set.id)}
                />
              ))}
            </RowList>
          </>
        )}

        {tab === 'break' && (
          <>
            <RowList title="Failure scenarios">
              {scenarios.map((scenario) => (
                  <ScenarioCard
                    key={scenario.id}
                    scenario={scenario}
                    state={scenarioState(jobs, selected, scenario.id)}
                    jobs={jobs}
                    worktree={selected}
                    kibanaUrl={current?.kibanaUp ? current.kibanaUrl : undefined}
                    disabledReason={disabledReason}
                    onBreak={() => runScenario(scenario, 'break')}
                    onFix={() => runScenario(scenario, 'fix')}
                  />
              ))}
            </RowList>
            {current?.kibanaUp && (
              <>
                <EuiSpacer size="l" />
                <SyntheticsPanel
                  worktree={current.name}
                  kibanaUrl={current.kibanaUrl}
                  status={syntheticsHere}
                  busy={Boolean(busy.synthetics)}
                  onRefresh={() => withBusy('synthetics', loadSynthetics)}
                />
              </>
            )}
          </>
        )}

        {tab === 'status' &&
          (current?.kibanaUp ? (
            <ResourcesPanel
              worktree={current.name}
              kibanaUrl={current.kibanaUrl}
              slos={resources.slos}
              rules={resources.rules}
              synthetics={syntheticsHere}
              tbs={tbsHere}
              resettableSets={sets.filter((s) => s.dataReset && !s.dataReset.sharedWith.some((other) => other < s.id))}
              busy={Boolean(busy.resources)}
              onRefresh={() =>
                withBusy('resources', async () => {
                  await Promise.all([loadResources(), loadSynthetics(), loadTbs()]);
                })
              }
              onCleanup={() =>
                withBusy('resources', async () => {
                  const result = await api.cleanup(current.name);
                  toast(
                    'Cleaned up',
                    result.errors.length ? 'warning' : 'success',
                    [`Deleted ${result.deletedSlos.length} SLOs and ${result.deletedRules.length} rules.`, ...result.errors].join(' ')
                  );
                  await loadResources();
                })
              }
              onReset={(setId) =>
                withBusy('resources', async () => {
                  const result = await api.reset(setId, current.name);
                  toast('Data reset', 'success', result.nextSteps.join(' '));
                })
              }
            />
          ) : (
            <EuiText size="s" color="subdued">
              <p>{disabledReason}</p>
            </EuiText>
          ))}

        {tab === 'chat' &&
          (current?.kibanaUp ? (
            <AgentBuilderPanel worktree={current.name} result={agentResult} busy={Boolean(busy.agentBuilder)} onSetup={setupAgent} />
          ) : (
            <EuiText size="s" color="subdued">
              <p>{disabledReason}</p>
            </EuiText>
          ))}
      </EuiPageTemplate.Section>

      {jobsOpen && (
        <EuiFlyout ownFocus size="m" onClose={() => setJobsOpen(false)} aria-labelledby="jobs-title">
          <EuiFlyoutHeader hasBorder>
            <EuiFlexGroup alignItems="center" responsive={false}>
              <EuiFlexItem>
                <EuiTitle size="s">
                  <h2 id="jobs-title">Jobs</h2>
                </EuiTitle>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlyoutHeader>
          <EuiFlyoutBody>
            {jobs.length === 0 ? (
              <EuiText size="s" color="subdued">
                <p>Nothing has run yet. Run a starter set and its progress shows up here.</p>
              </EuiText>
            ) : (
              <EuiFlexGroup direction="column" gutterSize="s">
                {[...jobs].reverse().map((job) => (
                  <EuiFlexItem key={job.id}>
                    <JobPanel
                      job={job}
                      setTitle={jobTitle(job)}
                      stopping={Boolean(busy[`stop-${job.id}`])}
                      onStop={() =>
                        withBusy(`stop-${job.id}`, async () => {
                          await api.stop(job.id);
                          await loadJobs();
                        })
                      }
                    />
                  </EuiFlexItem>
                ))}
              </EuiFlexGroup>
            )}
          </EuiFlyoutBody>
        </EuiFlyout>
      )}

      <EuiGlobalToastList
        toasts={toasts}
        dismissToast={(t) => setToasts((all) => all.filter((x) => x.id !== t.id))}
        toastLifeTimeMs={8000}
      />
    </EuiPageTemplate>
  );
}
