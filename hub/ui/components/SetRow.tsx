import { EuiBadge, EuiButton, EuiFlexItem, EuiToolTip } from '@elastic/eui';
import type { StarterSet } from '../api.ts';
import { Info, Row } from './Row.tsx';

const NEEDS: Record<string, string> = { kibana: 'Kibana', docker: 'Docker', stateful: 'stateful Elasticsearch' };

/** One starter set as one line: title, tagline, details behind the info icon, Run. */
export function SetRow({
  set,
  recommended,
  disabledReason,
  running,
  onRun,
}: {
  set: StarterSet;
  recommended: boolean;
  disabledReason?: string;
  running: boolean;
  onRun: () => void;
}) {
  const creates = set.resources ? (set.resources.burnRateRule ? 'an SLO and a burn-rate rule' : 'an SLO') : undefined;
  const longRunning = set.steps.some((s) => s.longRunning);
  const runButton = (
    <EuiButton
      size="s"
      fill={recommended}
      iconType="play"
      onClick={onRun}
      isDisabled={Boolean(disabledReason) || running}
      isLoading={running}
    >
      {running ? 'Running' : 'Run'}
    </EuiButton>
  );

  return (
    <Row
      name={set.title}
      detail={set.tagline}
      highlight={recommended}
      info={
        <Info label={`About ${set.title}`}>
          <p>{set.summary}</p>
          <p>
            <strong>Inside</strong>
          </p>
          <ul>
            {set.contents.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p>
            <strong>Try next</strong>
          </p>
          <ul>
            {set.tryNext.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p>
            Needs {set.requires.map((r) => NEEDS[r] ?? r).join(', ')}.
            {creates ? ` Creates ${creates}.` : ''}
            {longRunning ? ' Keeps ingesting until you stop it.' : ''} Id: <code>{set.id}</code>
          </p>
        </Info>
      }
    >
      {recommended && (
        <EuiFlexItem grow={false}>
          <EuiBadge color="accent" iconType="sparkles">
            Best match
          </EuiBadge>
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        {disabledReason ? <EuiToolTip content={disabledReason}>{runButton}</EuiToolTip> : runButton}
      </EuiFlexItem>
    </Row>
  );
}
