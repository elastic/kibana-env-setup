import { useState } from 'react';
import {
  EuiBasicTable,
  EuiButton,
  EuiButtonEmpty,
  EuiConfirmModal,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import type { RuleStatus, SloStatus, StarterSet } from '../api.ts';
import { NextSteps } from './NextSteps.tsx';

const SLO_COLORS: Record<string, string> = {
  HEALTHY: 'success',
  DEGRADING: 'warning',
  VIOLATED: 'danger',
  NO_DATA: 'subdued',
};

const pct = (value: number | null) => (value === null ? '–' : `${(value * 100).toFixed(2)}%`);

type Confirm = { kind: 'cleanup' } | { kind: 'reset'; set: StarterSet };

export function ResourcesPanel({
  worktree,
  slos,
  rules,
  nextSteps,
  resettableSets,
  busy,
  onRefresh,
  onCleanup,
  onReset,
}: {
  worktree: string;
  slos: SloStatus[];
  rules: RuleStatus[];
  nextSteps: string[];
  resettableSets: StarterSet[];
  busy: boolean;
  onRefresh: () => void;
  onCleanup: () => void;
  onReset: (setId: string) => void;
}) {
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  return (
    <EuiPanel hasBorder paddingSize="l">
      <EuiFlexGroup alignItems="center" responsive={false}>
        <EuiFlexItem>
          <EuiTitle size="xs">
            <h3>SLOs and rules the hub created in {worktree}</h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty size="s" iconType="refresh" onClick={onRefresh} isLoading={busy}>
            Refresh
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiBasicTable<SloStatus>
        tableCaption="SLOs created by the hub"
        items={slos}
        noItemsMessage="No SLOs yet. Run slo-healthy or slo-burning to create one."
        columns={[
          {
            field: 'name',
            name: 'SLO',
            render: (name: string, slo: SloStatus) => (
              <EuiLink href={slo.url} target="_blank" external>
                {name}
              </EuiLink>
            ),
          },
          {
            field: 'status',
            name: 'Status',
            render: (status: string) => (
              <EuiHealth color={SLO_COLORS[status] ?? 'subdued'}>{status.replace('_', ' ').toLowerCase()}</EuiHealth>
            ),
          },
          { field: 'sliValue', name: 'SLI', render: (v: number | null) => pct(v) },
          { field: 'errorBudgetRemaining', name: 'Error budget left', render: (v: number | null) => pct(v) },
        ]}
      />
      <EuiSpacer size="m" />
      <EuiBasicTable<RuleStatus>
        tableCaption="Rules created by the hub"
        items={rules}
        noItemsMessage="No rules yet. slo-burning creates a burn-rate rule."
        columns={[
          {
            field: 'name',
            name: 'Burn-rate rule',
            render: (name: string, rule: RuleStatus) => (
              <EuiLink href={rule.url} target="_blank" external>
                {name}
              </EuiLink>
            ),
          },
          {
            field: 'activeAlerts',
            name: 'Active alerts',
            render: (n: number | null) =>
              n === null ? '–' : <EuiHealth color={n > 0 ? 'danger' : 'success'}>{n}</EuiHealth>,
          },
          { field: 'lastOutcome', name: 'Last run', render: (v: string | null) => v ?? 'not run yet' },
        ]}
      />
      <EuiSpacer size="m" />
      <NextSteps steps={nextSteps} />
      <EuiSpacer size="m" />
      <EuiFlexGroup gutterSize="s" wrap responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiButton size="s" color="danger" iconType="trash" onClick={() => setConfirm({ kind: 'cleanup' })}>
            Clean up SLOs and rules
          </EuiButton>
        </EuiFlexItem>
        {resettableSets.map((set) => (
          <EuiFlexItem grow={false} key={set.id}>
            <EuiButton size="s" color="danger" iconType="eraser" onClick={() => setConfirm({ kind: 'reset', set })}>
              Reset {set.id} data
            </EuiButton>
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiText size="xs" color="subdued">
        For a clean start: stop the jobs, clean up, reset the data, then run the sets again.
      </EuiText>

      {confirm?.kind === 'cleanup' && (
        <EuiConfirmModal
          title="Clean up SLOs and rules?"
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            setConfirm(null);
            onCleanup();
          }}
          cancelButtonText="Cancel"
          confirmButtonText="Clean up"
          buttonColor="danger"
        >
          <p>
            Deletes every SLO and burn-rate rule the hub created in <strong>{worktree}</strong>. Objects you created by
            hand stay, and so does the ingested data.
          </p>
        </EuiConfirmModal>
      )}
      {confirm?.kind === 'reset' && (
        <EuiConfirmModal
          title={`Reset ${confirm.set.id} data?`}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const setId = confirm.set.id;
            setConfirm(null);
            onReset(setId);
          }}
          cancelButtonText="Cancel"
          confirmButtonText="Delete the data"
          buttonColor="danger"
        >
          <p>
            Deletes the indices <code>{confirm.set.dataReset?.indexPattern}</code> in <strong>{worktree}</strong>.
          </p>
          {confirm.set.dataReset?.sharedWith.length ? (
            <p>
              {confirm.set.dataReset.sharedWith.join(' and ')} write to the same indices, so their data goes too.
            </p>
          ) : null}
          <p>Stop the jobs writing to it first; the hub refuses otherwise.</p>
        </EuiConfirmModal>
      )}
    </EuiPanel>
  );
}
