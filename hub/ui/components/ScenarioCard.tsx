import { EuiAccordion, EuiBadge, EuiButton, EuiCallOut, EuiFlexGroup, EuiFlexItem, EuiPanel, EuiSpacer, EuiText, EuiTitle, EuiToolTip } from '@elastic/eui';
import { useEffect, useState, type ReactElement } from 'react';
import { scenarioProgress, type ScenarioState } from '../../core/scenarios.ts';
import type { JobView, Scenario } from '../api.ts';

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** "Kibana should show it around 10:07 (in about 3 min)" while waiting; re-renders every 15 s. */
function Waiting({ jobs, worktree, scenario }: { jobs: JobView[]; worktree: string; scenario: Scenario }) {
  const [now, setNow] = useState(Date.now());
  const progress = scenarioProgress(jobs, worktree, scenario, now);
  useEffect(() => {
    if (!progress) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [Boolean(progress)]);
  if (!progress) return null;

  const minutesLeft = progress.expectedBy ? Math.max(0, Math.ceil((Date.parse(progress.expectedBy) - now) / 60_000)) : 0;
  const title =
    progress.action === 'break'
      ? `Broken at ${time(progress.since)}. Kibana should show it around ${time(progress.expectedBy!)}${minutesLeft > 0 ? ` (in about ${minutesLeft} min)` : ''}.`
      : `Fixed at ${time(progress.since)}. Recovering…`;
  return (
    <>
      <EuiSpacer size="s" />
      <EuiCallOut size="s" color={progress.action === 'break' ? 'warning' : 'success'} iconType="clock" title={title}>
        <EuiText size="s">
          <p>{progress.message}</p>
        </EuiText>
      </EuiCallOut>
    </>
  );
}

const STATE: Record<ScenarioState, { color: string; label: string }> = {
  ok: { color: 'hollow', label: 'Not broken' },
  broken: { color: 'danger', label: 'Broken' },
  working: { color: 'primary', label: 'Working' },
};

/** One failure you can inject and undo. Fix is always offered: the hub forgets state when it restarts. */
export function ScenarioCard({
  scenario,
  state,
  jobs,
  worktree,
  kibanaUrl,
  disabledReason,
  onBreak,
  onFix,
}: {
  scenario: Scenario;
  state: ScenarioState;
  jobs: JobView[];
  worktree: string;
  kibanaUrl?: string;
  disabledReason?: string;
  onBreak: () => void;
  onFix: () => void;
}) {
  const working = state === 'working';
  const withReason = (button: ReactElement) =>
    disabledReason ? <EuiToolTip content={disabledReason}>{button}</EuiToolTip> : button;

  return (
    <EuiPanel hasBorder paddingSize="m">
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xs">
            <h3>{scenario.title}</h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiBadge color={STATE[state].color}>{STATE[state].label}</EuiBadge>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            <code>{scenario.id}</code>
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="xs" />
      <EuiText size="s">
        <p>{scenario.breaks}</p>
      </EuiText>
      <EuiAccordion id={`see-${scenario.id}`} buttonContent={`What you will see (after ${scenario.visibleAfter})`} paddingSize="s">
        <EuiText size="s">
          <ul>
            {scenario.youWillSee.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {kibanaUrl && (
            <p>
              Look here:{' '}
              {scenario.lookAt.map((link, i) => (
                <span key={link.path}>
                  {i > 0 && ', '}
                  <a href={`${kibanaUrl}${link.path}`} target="_blank" rel="noreferrer">
                    {link.label}
                  </a>
                </span>
              ))}
            </p>
          )}
          <p>
            <strong>Fix:</strong> {scenario.fixes}
          </p>
        </EuiText>
      </EuiAccordion>
      {scenario.caveats?.length ? (
        <>
          <EuiSpacer size="xs" />
          <EuiCallOut size="s" color="warning" iconType="warning" title="Good to know">
            <EuiText size="s">
              <ul>
                {scenario.caveats.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </EuiText>
          </EuiCallOut>
        </>
      ) : null}
      {state !== 'working' && <Waiting jobs={jobs} worktree={worktree} scenario={scenario} />}
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="s" responsive={false}>
        <EuiFlexItem grow={false}>
          {withReason(
            <EuiButton size="s" color="danger" iconType="stop" onClick={onBreak} isDisabled={Boolean(disabledReason) || working}>
              Break
            </EuiButton>
          )}
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          {withReason(
            <EuiButton size="s" color="success" iconType="check" onClick={onFix} isDisabled={Boolean(disabledReason) || working}>
              Fix
            </EuiButton>
          )}
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
}
