import { useState } from 'react';
import {
  EuiButtonEmpty,
  EuiConfirmModal,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiLink,
  EuiPopover,
  EuiSpacer,
} from '@elastic/eui';
import type { RuleStatus, SloStatus, StarterSet, SyntheticsView } from '../api.ts';
import { Row, RowList } from './Row.tsx';
import { headline } from './SyntheticsPanel.tsx';

/**
 * The Status tab: one line each for SLOs, alerts and Synthetics, each linking to the Kibana page
 * with the details. Not a second Kibana: counts and a colour, nothing more.
 */

const SLO_ORDER = ['VIOLATED', 'DEGRADING', 'HEALTHY', 'NO_DATA'];
const SLO_COLORS: Record<string, string> = { HEALTHY: 'success', DEGRADING: 'warning', VIOLATED: 'danger', NO_DATA: 'subdued' };
const sloWord = (s: string) => s.replace('_', ' ').toLowerCase();

function sloSummary(slos: SloStatus[]) {
  if (slos.length === 0) return { color: 'subdued', text: 'None yet. Run slo-healthy or slo-burning.' };
  const counts = new Map<string, number>();
  for (const slo of slos) counts.set(slo.status, (counts.get(slo.status) ?? 0) + 1);
  const ordered = SLO_ORDER.filter((s) => counts.has(s)).concat([...counts.keys()].filter((s) => !SLO_ORDER.includes(s)));
  return {
    color: SLO_COLORS[ordered[0]] ?? 'subdued',
    text: ordered.map((s) => `${counts.get(s)} ${sloWord(s)}`).join(' · '),
  };
}

function alertSummary(rules: RuleStatus[]) {
  if (rules.length === 0) return { color: 'subdued', text: 'No rules yet. slo-burning creates one.' };
  const active = rules.reduce((n, r) => n + (r.activeAlerts ?? 0), 0);
  const ruleText = `${rules.length} rule${rules.length === 1 ? '' : 's'}`;
  return active > 0
    ? { color: 'danger', text: `${ruleText} · ${active} active alert${active === 1 ? '' : 's'}` }
    : { color: 'success', text: `${ruleText} · no active alerts` };
}

type Confirm = { kind: 'cleanup' } | { kind: 'reset'; set: StarterSet };

export function ResourcesPanel({
  worktree,
  kibanaUrl,
  slos,
  rules,
  synthetics,
  resettableSets,
  busy,
  onRefresh,
  onCleanup,
  onReset,
}: {
  worktree: string;
  kibanaUrl: string;
  slos: SloStatus[];
  rules: RuleStatus[];
  synthetics?: SyntheticsView;
  resettableSets: StarterSet[];
  busy: boolean;
  onRefresh: () => void;
  onCleanup: () => void;
  onReset: (setId: string) => void;
}) {
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const slo = sloSummary(slos);
  const alerts = alertSummary(rules);
  const synth = synthetics ? headline(synthetics) : { color: 'subdued', text: 'Checking…' };
  const open = (path: string) => (
    <EuiFlexItem grow={false}>
      <EuiLink href={`${kibanaUrl}${path}`} target="_blank" external>
        Open in Kibana
      </EuiLink>
    </EuiFlexItem>
  );

  return (
    <>
      <RowList>
        <Row name="SLOs" detail={<EuiHealth color={slo.color}>{slo.text}</EuiHealth>}>
          {open('/app/slos')}
        </Row>
        <Row name="Alerts" detail={<EuiHealth color={alerts.color}>{alerts.text}</EuiHealth>}>
          {open('/app/observability/alerts')}
        </Row>
        <Row name="Synthetics" detail={<EuiHealth color={synth.color}>{synth.text}</EuiHealth>}>
          {open('/app/synthetics')}
        </Row>
      </RowList>
      <EuiSpacer size="m" />
      <EuiFlexGroup gutterSize="s" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty size="s" iconType="refresh" onClick={onRefresh} isLoading={busy}>
            Refresh
          </EuiButtonEmpty>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty size="s" color="danger" iconType="trash" onClick={() => setConfirm({ kind: 'cleanup' })}>
            Clean up SLOs and rules
          </EuiButtonEmpty>
        </EuiFlexItem>
        {resettableSets.length > 0 && (
          <EuiFlexItem grow={false}>
            <EuiPopover
              isOpen={resetOpen}
              closePopover={() => setResetOpen(false)}
              panelPaddingSize="none"
              button={
                <EuiButtonEmpty size="s" color="danger" iconType="eraser" onClick={() => setResetOpen((o) => !o)}>
                  Reset data
                </EuiButtonEmpty>
              }
            >
              <EuiContextMenuPanel
                items={resettableSets.map((set) => (
                  <EuiContextMenuItem
                    key={set.id}
                    onClick={() => {
                      setResetOpen(false);
                      setConfirm({ kind: 'reset', set });
                    }}
                  >
                    {set.dataReset?.sharedWith.length ? `${[set.id, ...set.dataReset.sharedWith].join(' and ')}` : set.id}
                  </EuiContextMenuItem>
                ))}
              />
            </EuiPopover>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>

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
            Deletes every SLO and burn-rate rule the hub created in <strong>{worktree}</strong>. Objects you made by hand
            stay, and so does the data.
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
            Deletes <code>{confirm.set.dataReset?.indexPattern}</code> in <strong>{worktree}</strong>.
          </p>
          {confirm.set.dataReset?.sharedWith.length ? (
            <p>{confirm.set.dataReset.sharedWith.join(' and ')} use the same indices, so their data goes too.</p>
          ) : null}
          <p>Stop the jobs writing to it first.</p>
        </EuiConfirmModal>
      )}
    </>
  );
}
