import { EuiBadge, EuiButtonEmpty, EuiButtonIcon, EuiFlexItem, EuiIcon, EuiPopover, EuiText, EuiToolTip } from '@elastic/eui';
import { Row } from './Row.tsx';
import { useEffect, useState, type ReactElement } from 'react';
import { scenarioProgress, type ScenarioState } from '../../core/scenarios.ts';
import type { JobView, Scenario } from '../api.ts';

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** One line while Kibana catches up: "Broken at 10:02 · shows in Kibana around 10:07 (~3 min)". */
function Waiting({ jobs, worktree, scenario, fallback }: { jobs: JobView[]; worktree: string; scenario: Scenario; fallback: ReactElement }) {
  const [now, setNow] = useState(Date.now());
  const progress = scenarioProgress(jobs, worktree, scenario, now);
  useEffect(() => {
    if (!progress) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [Boolean(progress)]);
  if (!progress) return fallback;

  const minutesLeft = progress.expectedBy ? Math.max(0, Math.ceil((Date.parse(progress.expectedBy) - now) / 60_000)) : 0;
  const text =
    progress.action === 'break'
      ? `Broken at ${time(progress.since)} · shows in Kibana around ${time(progress.expectedBy!)}${minutesLeft > 0 ? ` (~${minutesLeft} min)` : ''}`
      : `Fixed at ${time(progress.since)} · recovering`;
  return (
    <EuiToolTip content={progress.message}>
      <EuiText size="xs" color={progress.action === 'break' ? 'warning' : 'success'} tabIndex={0}>
        <EuiIcon type="clock" size="s" /> {text}
      </EuiText>
    </EuiToolTip>
  );
}

/** What you will see, where, and what Fix does: behind an info icon to keep the row short. */
function Details({ scenario, kibanaUrl }: { scenario: Scenario; kibanaUrl?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <EuiPopover
      isOpen={open}
      closePopover={() => setOpen(false)}
      panelStyle={{ maxWidth: 420 }}
      button={
        <EuiButtonIcon iconType="info" color="text" aria-label={`What ${scenario.title} does`} onClick={() => setOpen((o) => !o)} />
      }
    >
      <EuiText size="s">
        <p>{scenario.breaks}</p>
        <p>
          <strong>You will see</strong> (after {scenario.visibleAfter}):
        </p>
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
    </EuiPopover>
  );
}

/** One failure you can inject and undo, as a single row. Fix is always offered: the hub forgets state when it restarts. */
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
  const disabled = Boolean(disabledReason) || working;
  const withReason = (button: ReactElement) =>
    disabledReason ? <EuiToolTip content={disabledReason}>{button}</EuiToolTip> : button;

  const summary = (
    <EuiText size="s" color="subdued">
      {scenario.summary}
    </EuiText>
  );
  return (
    <Row
      name={scenario.title}
      detail={working ? summary : <Waiting jobs={jobs} worktree={worktree} scenario={scenario} fallback={summary} />}
      info={<Details scenario={scenario} kibanaUrl={kibanaUrl} />}
    >
      {state === 'broken' && (
        <EuiFlexItem grow={false}>
          <EuiBadge color="danger">Broken</EuiBadge>
        </EuiFlexItem>
      )}
      {working && (
        <EuiFlexItem grow={false}>
          <EuiBadge color="primary">Working…</EuiBadge>
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        {withReason(
          <EuiButtonEmpty size="s" color="danger" onClick={onBreak} isDisabled={disabled}>
            Break
          </EuiButtonEmpty>
        )}
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        {withReason(
          <EuiButtonEmpty size="s" color="success" onClick={onFix} isDisabled={disabled}>
            Fix
          </EuiButtonEmpty>
        )}
      </EuiFlexItem>
    </Row>
  );
}
