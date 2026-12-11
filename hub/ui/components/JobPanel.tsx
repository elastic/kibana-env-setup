import {
  EuiAccordion,
  EuiButton,
  EuiCodeBlock,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import type { JobView } from '../api.ts';
import { isServersSetId } from '../../core/servers.ts';
import { NextSteps } from './NextSteps.tsx';

const STATUS: Record<string, { color: string; label: (job: JobView) => string }> = {
  running: {
    color: 'primary',
    label: (job) =>
      isServersSetId(job.setId)
        ? 'Working…'
        : job.phase === 'ingesting'
          ? 'Ingesting'
          : `Setting up (step ${job.currentStep} of ${job.totalSteps})`,
  },
  // A start only starts Kibana; whether it is up is the menu's job to say.
  succeeded: {
    color: 'success',
    label: (job) => (job.setId === 'servers:start' ? 'Started' : job.setId === 'servers:stop' ? 'Stopped' : 'Done'),
  },
  failed: { color: 'danger', label: () => 'Failed' },
  stopped: { color: 'subdued', label: () => 'Stopped' },
};

const RESOURCES: Record<string, string> = {
  waiting: 'Waiting for the first documents before creating the SLO',
  creating: 'Creating Kibana objects',
  created: 'Kibana objects ready',
  failed: 'Creating Kibana objects failed',
  skipped: 'Kibana objects skipped',
};

export function JobPanel({
  job,
  setTitle,
  stopping,
  onStop,
}: {
  job: JobView;
  setTitle: string;
  stopping: boolean;
  onStop: () => void;
}) {
  const status = STATUS[job.status] ?? STATUS.running;
  return (
    <EuiPanel hasBorder paddingSize="m">
      <EuiFlexGroup alignItems="center" responsive={false} gutterSize="m">
        <EuiFlexItem>
          <EuiTitle size="xxs">
            <h4>
              {setTitle} on {job.worktree} <span style={{ fontWeight: 400 }}>({job.id})</span>
            </h4>
          </EuiTitle>
          <EuiHealth color={status.color}>{status.label(job)}</EuiHealth>
          {job.resources && (
            <EuiText size="xs" color={job.resources.status === 'failed' ? 'danger' : 'subdued'}>
              {RESOURCES[job.resources.status] ?? job.resources.status}
              {job.resources.items.some((i) => i.reused) ? ' (reused from an earlier run)' : ''}
            </EuiText>
          )}
        </EuiFlexItem>
        {/* A start or stop of the servers finishes by itself; cancelling it halfway leaves a mix. */}
        {job.status === 'running' && !isServersSetId(job.setId) && (
          <EuiFlexItem grow={false}>
            <EuiButton size="s" color="danger" iconType="stop" onClick={onStop} isLoading={stopping}>
              Stop
            </EuiButton>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <NextSteps steps={job.nextSteps} links={job.explore} />
      {job.logTail.length > 0 && (
        <EuiAccordion id={`log-${job.id}`} buttonContent="Log" paddingSize="s">
          <EuiCodeBlock fontSize="s" paddingSize="s" overflowHeight={240} isCopyable>
            {job.logTail.join('\n')}
          </EuiCodeBlock>
        </EuiAccordion>
      )}
    </EuiPanel>
  );
}
