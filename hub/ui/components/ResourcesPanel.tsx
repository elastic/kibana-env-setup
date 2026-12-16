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
  EuiText,
} from '@elastic/eui';
import { formatAge, staleSets } from '../../core/freshness.ts';
import type { RuleStatus, SloStatus, StarterSet, SyntheticsView, TbsView } from '../api.ts';
import { Row, RowList } from './Row.tsx';
import { headline } from './SyntheticsPanel.tsx';

/**
 * The Status tab: one line each for SLOs, alerts, Synthetics and (where available) tail-based sampling, each linking to the Kibana page
 * with the details. Not a second Kibana: counts and a colour, nothing more.
 */

const SLO_ORDER = ['VIOLATED', 'DEGRADING', 'HEALTHY', 'NO_DATA'];
const SLO_COLORS: Record<string, string> = { HEALTHY: 'success', DEGRADING: 'warning', VIOLATED: 'danger', NO_DATA: 'subdued' };
const sloWord = (s: string) => s.replace('_', ' ').toLowerCase();

export function sloSummary(slos: SloStatus[]) {
  if (slos.length === 0) return { color: 'subdued', text: 'None yet. Run slo-healthy or slo-burning.', stale: '' };
  const counts = new Map<string, number>();
  for (const slo of slos) counts.set(slo.status, (counts.get(slo.status) ?? 0) + 1);
  const ordered = SLO_ORDER.filter((s) => counts.has(s)).concat([...counts.keys()].filter((s) => !SLO_ORDER.includes(s)));
  // Data that stopped arriving is said on the line itself: the SLO keeps its status, so nothing else shows it.
  const stale = staleSets(slos)
    .map(({ setId, ageMinutes }) => `No new ${setId} data for ${formatAge(ageMinutes)}. Run it again.`)
    .join(' ');
  return {
    color: SLO_COLORS[ordered[0]] ?? 'subdued',
    text: ordered.map((s) => `${counts.get(s)} ${sloWord(s)}`).join(' · '),
    stale,
  };
}

export function alertSummary(rules: RuleStatus[], slos: SloStatus[] = []) {
  if (rules.length === 0) return { color: 'subdued', text: 'No rules yet. slo-burning creates one.' };
  const active = rules.reduce((n, r) => n + (r.activeAlerts ?? 0), 0);
  const ruleText = `${rules.length} rule${rules.length === 1 ? '' : 's'}`;
  if (active > 0) return { color: 'danger', text: `${ruleText} · ${active} active alert${active === 1 ? '' : 's'}` };
  // "No active alerts" on stopped data is not good news: the alert recovered because nothing arrives.
  const stale = new Set(staleSets(slos).map((s) => s.setId));
  return rules.some((r) => r.setId && stale.has(r.setId))
    ? { color: 'subdued', text: `${ruleText} · no active alerts (no new data)` }
    : { color: 'success', text: `${ruleText} · no active alerts` };
}

/** One line for tail-based sampling. TBS has no Kibana page yet, so there is no link. */
export function tbsSummary(tbs: TbsView) {
  if (tbs.notes.length) return { color: 'subdued', text: 'Could not read the settings.' };
  if (!tbs.saved) return { color: 'subdued', text: 'Not set up. Run apm-tbs-basic.' };
  if (!tbs.enabled) return { color: 'subdued', text: 'Off' };
  const on = `On · ${tbs.policies} polic${tbs.policies === 1 ? 'y' : 'ies'}`;
  if (tbs.policyState === 'failed') return { color: 'danger', text: `${on} · the control API failed` };
  if (tbs.policyState === 'pending') return { color: 'warning', text: `${on} · waiting for the control API` };
  return { color: 'success', text: `${on} · synced` };
}

type Confirm = { kind: 'cleanup' } | { kind: 'reset'; set: StarterSet };

export function ResourcesPanel({
  worktree,
  kibanaUrl,
  slos,
  rules,
  synthetics,
  tbs,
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
  /** Left out, or not available, on a Kibana without the tail-sampling routes: the line is hidden. */
  tbs?: TbsView;
  resettableSets: StarterSet[];
  busy: boolean;
  onRefresh: () => void;
  onCleanup: () => void;
  onReset: (setId: string) => void;
}) {
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const slo = sloSummary(slos);
  const alerts = alertSummary(rules, slos);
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
        <Row
          name="SLOs"
          detail={
            <>
              <EuiHealth color={slo.color}>{slo.text}</EuiHealth>
              {slo.stale && (
                <EuiText size="s" color="warning">
                  {slo.stale}
                </EuiText>
              )}
            </>
          }
        >
          {open('/app/slos')}
        </Row>
        <Row name="Alerts" detail={<EuiHealth color={alerts.color}>{alerts.text}</EuiHealth>}>
          {open('/app/observability/alerts')}
        </Row>
        <Row name="Synthetics" detail={<EuiHealth color={synth.color}>{synth.text}</EuiHealth>}>
          {open('/app/synthetics')}
        </Row>
        {tbs?.available && (
          <Row
            name="Tail-based sampling"
            detail={<EuiHealth color={tbsSummary(tbs).color}>{tbsSummary(tbs).text}</EuiHealth>}
          />
        )}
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
