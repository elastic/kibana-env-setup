import {
  EuiAccordion,
  EuiBadge,
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import type { StarterSet } from '../api.ts';

const NEEDS: Record<string, string> = { kibana: 'Kibana', docker: 'Docker', stateful: 'Stateful ES' };

export function SetCard({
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
  const creates = set.resources ? (set.resources.burnRateRule ? 'Creates an SLO and a burn-rate rule' : 'Creates an SLO') : undefined;
  const runButton = (
    <EuiButton
      fill={recommended}
      iconType="play"
      size="s"
      onClick={onRun}
      isDisabled={Boolean(disabledReason) || running}
      isLoading={running}
    >
      {running ? 'Running' : 'Run'}
    </EuiButton>
  );

  return (
    <EuiPanel hasBorder paddingSize="l" color={recommended ? 'primary' : 'plain'} style={{ height: '100%' }}>
      <EuiFlexGroup direction="column" gutterSize="s" style={{ height: '100%' }}>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
            <EuiFlexItem grow={false}>
              <EuiTitle size="xs">
                <h3>{set.title}</h3>
              </EuiTitle>
            </EuiFlexItem>
            {recommended && (
              <EuiFlexItem grow={false}>
                <EuiBadge color="accent" iconType="sparkles">
                  Recommended
                </EuiBadge>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
          <EuiText size="xs" color="subdued">
            <code>{set.id}</code>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="s">
            <p>{set.summary}</p>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
            {set.requires.map((r) => (
              <EuiFlexItem grow={false} key={r}>
                <EuiBadge color="hollow">Needs {NEEDS[r] ?? r}</EuiBadge>
              </EuiFlexItem>
            ))}
            {creates && (
              <EuiFlexItem grow={false}>
                <EuiBadge color="success">{creates}</EuiBadge>
              </EuiFlexItem>
            )}
            {set.steps.some((s) => s.longRunning) && (
              <EuiFlexItem grow={false}>
                <EuiBadge color="hollow" iconType="clock">
                  Keeps ingesting until stopped
                </EuiBadge>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        </EuiFlexItem>
        <EuiFlexItem grow={true}>
          <EuiAccordion id={`contents-${set.id}`} buttonContent="What's inside" paddingSize="s">
            <EuiText size="s">
              <ul>
                {set.contents.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </EuiText>
          </EuiAccordion>
          <EuiAccordion id={`try-${set.id}`} buttonContent="What to try once it's ready" paddingSize="s">
            <EuiText size="s">
              <ul>
                {set.tryNext.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </EuiText>
          </EuiAccordion>
        </EuiFlexItem>
        <EuiSpacer size="xs" />
        <EuiFlexItem grow={false}>
          <div>{disabledReason ? <EuiToolTip content={disabledReason}>{runButton}</EuiToolTip> : runButton}</div>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
}
