import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EuiButton,
  EuiCallOut,
  EuiFieldText,
  EuiFlexGrid,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiGlobalToastList,
  EuiHealth,
  EuiHorizontalRule,
  EuiPageTemplate,
  EuiPanel,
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
  Worktree,
} from './api.ts';
import { scenarioState } from '../core/scenarios.ts';
import { AgentBuilderPanel } from './components/AgentBuilderPanel.tsx';
import { JobPanel } from './components/JobPanel.tsx';
import { NextSteps } from './components/NextSteps.tsx';
import { ResourcesPanel } from './components/ResourcesPanel.tsx';
import { ScenarioCard } from './components/ScenarioCard.tsx';
import { SetCard } from './components/SetCard.tsx';
import { SyntheticsPanel } from './components/SyntheticsPanel.tsx';

const JOB_POLL_MS = 3000;
const SLOW_POLL_MS = 15000;

export function App() {
  const [sets, setSets] = useState<StarterSet[]>([]);
  const [worktrees, setWorktrees] = useState<Worktree[]>([]);
  const [worktreeSteps, setWorktreeSteps] = useState<string[]>([]);
  const [selected, setSelected] = useState<string>('');
  const [useCase, setUseCase] = useState('');
  const [recommendations, setRecommendations] = useState<Recommendation[] | null>(null);
  const [adviceSteps, setAdviceSteps] = useState<string[]>([]);
  const [jobs, setJobs] = useState<JobView[]>([]);
  const [resources, setResources] = useState<{ slos: SloStatus[]; rules: RuleStatus[]; nextSteps: string[] }>({
    slos: [],
    rules: [],
    nextSteps: [],
  });
  const [synthetics, setSynthetics] = useState<SyntheticsView>();
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [scenarioIntro, setScenarioIntro] = useState('');
  const [agentSetup, setAgentSetup] = useState<AgentBuilderResult>();
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [toasts, setToasts] = useState<Toast[]>([]);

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

  useEffect(() => {
    api.sets().then((r) => setSets(r.sets)).catch((e) => toast('Could not load the starter sets', 'danger', e.message));
    api
      .scenarios()
      .then((r) => {
        setScenarios(r.scenarios);
        setScenarioIntro(r.nextSteps[0] ?? '');
      })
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

  const loadSynthetics = useCallback(async () => {
    if (!current?.kibanaUp) return setSynthetics(undefined);
    setSynthetics(await api.synthetics(current.name));
  }, [current?.name, current?.kibanaUp]);

  useEffect(() => {
    loadSynthetics().catch(() => {});
    const timer = setInterval(() => loadSynthetics().catch(() => {}), SLOW_POLL_MS);
    return () => clearInterval(timer);
  }, [loadSynthetics]);

  const recommended = useMemo(() => new Set((recommendations ?? []).slice(0, 1).map((r) => r.id)), [recommendations]);
  const runningKey = (setId: string) => `${setId}@${selected}`;
  const isRunning = (setId: string) =>
    jobs.some((j) => j.setId === setId && j.worktree === selected && j.status === 'running');
  const setTitle = (id: string) => sets.find((s) => s.id === id)?.title ?? id;
  const jobTitle = (job: JobView) =>
    job.scenario
      ? `${job.scenario.action === 'break' ? 'Break' : 'Fix'}: ${scenarios.find((s) => s.id === job.scenario!.id)?.title ?? job.scenario.id}`
      : setTitle(job.setId);

  const runScenario = (scenario: Scenario, action: 'break' | 'fix') =>
    withBusy(`scenario-${scenario.id}`, async () => {
      const result =
        action === 'break'
          ? await api.breakScenario(scenario.id, selected)
          : await api.fixScenario(scenario.id, selected);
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

  const disabledReason = !current
    ? 'Pick a worktree first.'
    : !current.kibanaUp
      ? `Kibana is not running in ${current.name}. Start it with ~/dev-start.sh first.`
      : undefined;

  const sortedJobs = [...jobs].reverse();

  return (
    <EuiPageTemplate restrictWidth={1200} panelled={false}>
      <EuiPageTemplate.Header
        iconType="logoObservability"
        pageTitle="Kibana data hub"
        description="Ready-made test data for your local Kibana. Pick what you are working on, run it, and open it in Kibana."
        rightSideItems={[
          <EuiFormRow label="Kibana worktree" key="wt" display="rowCompressed">
            <EuiSelect
              compressed
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              options={worktrees.map((w) => ({
                value: w.name,
                text: `${w.name} (:${w.kibanaPort}) ${w.kibanaUp ? '● up' : '○ down'}${w.isRemote ? ' · remote' : ''}${w.isServerless ? ' · serverless' : ''}`,
              }))}
            />
          </EuiFormRow>,
        ]}
      />

      <EuiPageTemplate.Section>
        {current && (
          <EuiHealth color={current.kibanaUp ? 'success' : 'subdued'}>
            {current.kibanaUp ? (
              <>
                Kibana is up at <a href={current.kibanaUrl} target="_blank" rel="noreferrer">{current.kibanaUrl}</a>
              </>
            ) : (
              `Kibana is not running in ${current.name}`
            )}
          </EuiHealth>
        )}
        {!worktrees.some((w) => w.kibanaUp) && worktrees.length > 0 && (
          <>
            <EuiSpacer size="m" />
            <EuiCallOut title="No Kibana is running" color="warning" iconType="warning">
              <NextSteps steps={worktreeSteps} />
            </EuiCallOut>
          </>
        )}

        <EuiSpacer size="l" />
        <EuiTitle size="s">
          <h2>What are you working on?</h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiFlexGroup gutterSize="s" responsive={false}>
          <EuiFlexItem>
            <EuiFieldText
              fullWidth
              placeholder='For example "SLO burn rate alerts", "private locations", "service map"'
              value={useCase}
              onChange={(e) => setUseCase(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && useCase.trim().length >= 3) askAdvisor();
              }}
              aria-label="Describe what you are working on"
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              iconType="sparkles"
              isDisabled={useCase.trim().length < 3}
              isLoading={busy.recommend}
              onClick={askAdvisor}
            >
              Recommend
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
        {recommendations && (
          <>
            <EuiSpacer size="s" />
            <EuiCallOut
              size="s"
              color={recommendations.length ? 'primary' : 'warning'}
              iconType={recommendations.length ? 'sparkles' : 'info'}
              title={
                recommendations.length
                  ? `Best match: ${recommendations[0].title}`
                  : 'No starter set fits that description'
              }
            >
              <NextSteps steps={adviceSteps} />
            </EuiCallOut>
          </>
        )}

        <EuiSpacer size="l" />
        <EuiTitle size="s">
          <h2>Starter sets</h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiFlexGrid columns={2} gutterSize="m">
          {sets.map((set) => (
            <EuiFlexItem key={set.id}>
              <SetCard
                set={set}
                recommended={recommended.has(set.id)}
                disabledReason={disabledReason}
                running={Boolean(busy[runningKey(set.id)]) || isRunning(set.id)}
                onRun={() => run(set.id)}
              />
            </EuiFlexItem>
          ))}
        </EuiFlexGrid>

        {scenarios.length > 0 && (
          <>
            <EuiSpacer size="xl" />
            <EuiTitle size="s">
              <h2>Failure scenarios</h2>
            </EuiTitle>
            <EuiSpacer size="xs" />
            <EuiText size="s" color="subdued">
              <p>{scenarioIntro}</p>
            </EuiText>
            <EuiSpacer size="s" />
            <EuiPanel hasBorder paddingSize="l">
              {scenarios.map((scenario, i) => (
                <div key={scenario.id}>
                  {i > 0 && <EuiHorizontalRule margin="xs" />}
                  <ScenarioCard
                    scenario={scenario}
                    state={scenarioState(jobs, selected, scenario.id)}
                    jobs={jobs}
                    worktree={selected}
                    kibanaUrl={current?.kibanaUp ? current.kibanaUrl : undefined}
                    disabledReason={disabledReason}
                    onBreak={() => runScenario(scenario, 'break')}
                    onFix={() => runScenario(scenario, 'fix')}
                  />
                </div>
              ))}
            </EuiPanel>
          </>
        )}

        {current?.kibanaUp && (
          <>
            <EuiSpacer size="m" />
            <SyntheticsPanel
              worktree={current.name}
              kibanaUrl={current.kibanaUrl}
              status={synthetics?.worktree === current.name ? synthetics : undefined}
              busy={Boolean(busy.synthetics)}
              onRefresh={() => withBusy('synthetics', loadSynthetics)}
            />
          </>
        )}

        <EuiSpacer size="xl" />
        <EuiTitle size="s">
          <h2>Jobs</h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        {sortedJobs.length === 0 ? (
          <EuiText size="s" color="subdued">
            <p>Nothing running yet. Run a starter set above; its progress and next steps show up here.</p>
          </EuiText>
        ) : (
          <EuiFlexGroup direction="column" gutterSize="s">
            {sortedJobs.map((job) => (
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

        {current?.kibanaUp && (
          <>
            <EuiSpacer size="xl" />
            <AgentBuilderPanel
              worktree={current.name}
              result={agentSetup?.worktree === current.name ? agentSetup : undefined}
              busy={Boolean(busy.agentBuilder)}
              onSetup={() =>
                withBusy('agentBuilder', async () => {
                  setAgentSetup(await api.setupAgentBuilder(current.name));
                })
              }
            />
            <EuiSpacer size="xl" />
            <ResourcesPanel
              worktree={current.name}
              slos={resources.slos}
              rules={resources.rules}
              nextSteps={resources.nextSteps}
              resettableSets={sets.filter((s) => s.dataReset && !s.dataReset.sharedWith.some((other) => other < s.id))}
              busy={Boolean(busy.resources)}
              onRefresh={() => withBusy('resources', loadResources)}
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
          </>
        )}
      </EuiPageTemplate.Section>

      <EuiGlobalToastList
        toasts={toasts}
        dismissToast={(t) => setToasts((all) => all.filter((x) => x.id !== t.id))}
        toastLifeTimeMs={8000}
      />
    </EuiPageTemplate>
  );
}
