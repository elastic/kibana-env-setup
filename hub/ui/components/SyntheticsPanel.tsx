import {
  EuiBasicTable,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { fleetServerDown, shortLocationLabel as shortLabel } from '../../core/guide.ts';
import type { MonitorStatus } from '../../core/synthetics.ts';
import type { LocationInfo, SyntheticsView } from '../api.ts';
import { NextSteps } from './NextSteps.tsx';

/**
 * One answer to "is my Synthetics setup working?", not a second Kibana: a headline, one row per
 * private location (monitors and the agent that runs them), and what to do when something is off.
 * The monitor and agent details stay in Kibana, one click away.
 */

const ORDER: MonitorStatus[] = ['up', 'down', 'pending', 'stale', 'disabled'];

const summary = (counts: Record<MonitorStatus, number>) =>
  ORDER.filter((s) => counts[s] > 0)
    .map((s) => `${counts[s]} ${s}`)
    .join(' · ');

const isDead = (l: LocationInfo) => l.agentsOnline === 0 && l.monitors > 0;

function headline(status: SyntheticsView): { color: string; text: string } {
  const total = status.monitors.length;
  if (total === 0 && status.privateLocations.length === 0) {
    return { color: 'subdued', text: 'No Synthetics yet. Run synthetics-minimal to get four monitors and a private location.' };
  }
  if (fleetServerDown(status)) {
    return { color: 'danger', text: 'Fleet Server is offline: Fleet cannot see any agent, so the agent status below is unknown.' };
  }
  const notRunning = status.privateLocations.filter(isDead).reduce((n, l) => n + l.monitors, 0);
  if (notRunning > 0) {
    return { color: 'danger', text: `${notRunning} of ${total} monitors are on a location with no online agent.` };
  }
  if (status.privateLocations.some((l) => l.agentsOnline === null)) {
    return { color: 'subdued', text: `${total} monitors (${summary(status.counts)}). Agent status unknown.` };
  }
  // Same rule as the next steps: an offline agent with an online neighbour is a leftover record.
  const needsAttention = status.agents.some(
    (a) =>
      a.status !== 'online' &&
      !(
        a.status === 'offline' &&
        a.location !== null &&
        status.agents.some((o) => o !== a && o.location === a.location && o.status === 'online')
      )
  );
  if (needsAttention) {
    return { color: 'warning', text: `${total} monitors (${summary(status.counts)}). An agent needs attention.` };
  }
  return { color: 'success', text: `${total} monitors (${summary(status.counts)}), agents online.` };
}

function agentCell(l: LocationInfo, fleetDown: boolean) {
  if (l.agentsOnline === null) return '–';
  // Fleet only hears from agents through Fleet Server: while it is down, "offline" means unknown.
  if (fleetDown && l.agentsOnline === 0 && (l.agentsTotal ?? 0) > 0) return <EuiHealth color="subdued">unknown (Fleet Server offline)</EuiHealth>;
  if (l.agentsTotal === 0) return <EuiHealth color="subdued">no agent</EuiHealth>;
  // Offline records next to an online agent are leftovers of replaced containers: not worth showing.
  if (l.agentsOnline > 0) return <EuiHealth color="success">online</EuiHealth>;
  const since = l.lastCheckin ? ` since ${new Date(l.lastCheckin).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '';
  return <EuiHealth color={l.monitors > 0 ? 'danger' : 'subdued'}>offline{since}</EuiHealth>;
}

export function SyntheticsPanel({
  worktree,
  kibanaUrl,
  status,
  busy,
  onRefresh,
}: {
  worktree: string;
  kibanaUrl: string;
  status?: SyntheticsView;
  busy: boolean;
  onRefresh: () => void;
}) {
  const head = status ? headline(status) : undefined;
  const healthy = head?.color === 'success';
  const fleetDown = status ? fleetServerDown(status) : false;
  return (
    <EuiPanel hasBorder paddingSize="l">
      <EuiFlexGroup alignItems="center" responsive={false} gutterSize="s">
        <EuiFlexItem>
          <EuiTitle size="xs">
            <h3>Synthetics in {worktree}</h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiLink href={`${kibanaUrl}/app/synthetics`} target="_blank" external>
            Open in Synthetics
          </EuiLink>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty size="s" iconType="refresh" onClick={onRefresh} isLoading={busy} aria-label="Refresh" />
        </EuiFlexItem>
      </EuiFlexGroup>

      {head && (
        <>
          <EuiSpacer size="s" />
          <EuiHealth color={head.color}>{head.text}</EuiHealth>
        </>
      )}

      {status && status.privateLocations.length > 0 && (
        <>
          <EuiSpacer size="m" />
          {/* EUI shows this as a table on wide screens and as cards on narrow ones: leave that alone. */}
          <EuiBasicTable<LocationInfo>
            tableCaption="Private locations, their monitors and agents"
            items={status.privateLocations}
            rowProps={(l) => (isDead(l) && !fleetDown ? { style: { background: 'rgba(189, 39, 30, 0.06)' } } : {})}
            columns={[
              {
                field: 'label',
                name: 'Private location',
                render: (label: string) => (
                  <EuiLink href={`${kibanaUrl}/app/synthetics/settings/private-locations`} target="_blank" title={label}>
                    {shortLabel(label)}
                  </EuiLink>
                ),
              },
              {
                field: 'monitors',
                name: 'Monitors',
                render: (n: number, l: LocationInfo) => (n === 0 ? '–' : `${n} (${summary(l.counts)})`),
              },
              { field: 'agentsOnline', name: 'Agent', render: (_: unknown, l: LocationInfo) => agentCell(l, fleetDown) },
            ]}
          />
        </>
      )}

      {status && status.notes.length > 0 && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="xs" color="warning">
            {status.notes.join(' ')}
          </EuiText>
        </>
      )}

      {status && !healthy && status.nextSteps.length > 0 && (
        <>
          <EuiSpacer size="m" />
          <NextSteps steps={status.nextSteps} />
        </>
      )}
    </EuiPanel>
  );
}
