import type { ReactElement } from 'react';
import { EuiButton, EuiButtonEmpty, EuiCallOut, EuiFlexGroup, EuiFlexItem, EuiIcon, EuiLoadingSpinner, EuiText } from '@elastic/eui';

export type StepStatus = 'pending' | 'running' | 'done' | 'failed';
export interface GetStartedStep {
  label: string;
  status: StepStatus;
}

export const GET_STARTED_SETS = ['slo-healthy', 'slo-burning'];

const ICON: Record<StepStatus, ReactElement> = {
  pending: <EuiIcon type="empty" size="m" />,
  running: <EuiLoadingSpinner size="m" />,
  done: <EuiIcon type="check" size="m" color="success" />,
  failed: <EuiIcon type="error" size="m" color="danger" />,
};

/**
 * One button for a first visit: SLO data (healthy and burning) plus the Kibana chat. Synthetics stays
 * out on purpose: its first run pulls Docker images for minutes.
 */
export function GetStarted({
  steps,
  chatUrl,
  disabledReason,
  onStart,
  onDismiss,
}: {
  steps?: GetStartedStep[];
  chatUrl?: string;
  disabledReason?: string;
  onStart: () => void;
  onDismiss: () => void;
}) {
  const running = steps?.some((s) => s.status === 'running') ?? false;
  const failed = steps?.some((s) => s.status === 'failed') ?? false;
  const done = Boolean(steps?.length) && steps!.every((s) => s.status === 'done');

  if (done) {
    return (
      <EuiCallOut size="s" color="success" iconType="check" title="You’re set: SLO data is flowing and the chat is ready." onDismiss={onDismiss}>
        <EuiText size="s">
          <p>
            {chatUrl && (
              <a href={chatUrl} target="_blank" rel="noreferrer">
                Open the chat
              </a>
            )}{' '}
            and ask: “How are my SLOs and alerts doing?” The burn-rate alert fires within a few minutes.
          </p>
        </EuiText>
      </EuiCallOut>
    );
  }

  return (
    <EuiCallOut size="s" color="primary" iconType="sparkles" title="New here? Load SLO data and connect Kibana’s chat in one go." onDismiss={running ? undefined : onDismiss}>
      {steps ? (
        <EuiFlexGroup gutterSize="m" responsive={false} wrap alignItems="center">
          {steps.map((step) => (
            <EuiFlexItem grow={false} key={step.label}>
              <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
                <EuiFlexItem grow={false}>{ICON[step.status]}</EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiText size="s">{step.label}</EuiText>
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiFlexItem>
          ))}
          {failed && (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty size="xs" onClick={onStart}>
                Try again
              </EuiButtonEmpty>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      ) : (
        <EuiButton size="s" fill onClick={onStart} isDisabled={Boolean(disabledReason)} title={disabledReason}>
          Get started
        </EuiButton>
      )}
    </EuiCallOut>
  );
}
