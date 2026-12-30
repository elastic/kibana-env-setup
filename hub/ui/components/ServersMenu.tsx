import { useState } from 'react';
import { EuiButton, EuiButtonEmpty, EuiFlexGroup, EuiFlexItem, EuiHealth, EuiPopover, EuiText } from '@elastic/eui';
import type { ServersActivity } from '../../core/servers.ts';
import type { Worktree } from '../api.ts';

const ACTIVITY_LABEL: Record<ServersActivity, string> = {
  starting: 'Kibana starting…',
  restarting: 'Kibana restarting…',
  stopping: 'Kibana stopping…',
};

const ACTIVITY_NOTE: Record<ServersActivity, string> = {
  starting: 'Starting. The first start can take several minutes.',
  restarting: 'Restarting. It can take several minutes.',
  stopping: 'Stopping.',
};

/** One status line: a colour dot, the name and, when something is wrong, one plain sentence. */
function Status({
  ok,
  label,
  problem,
  busy,
  note,
}: {
  ok: boolean | undefined;
  label: string;
  problem?: string;
  /** Something is starting, restarting or stopping: a warning dot instead of green or red. */
  busy?: boolean;
  /** Say it in words too (once per menu, not on every line). */
  note?: string;
}) {
  if (ok === undefined) return null;
  const text = busy ? note : !ok ? problem : undefined;
  return (
    <EuiHealth color={busy ? 'warning' : ok ? 'success' : 'danger'}>
      {label}
      {text ? <EuiText size="xs" color="subdued">{text}</EuiText> : null}
    </EuiHealth>
  );
}

/**
 * The header's worktree status: Kibana, Elasticsearch and (serverless only) Docker, with Start,
 * Restart and Stop. Their output shows under Jobs. There is no Attach: it needs a terminal.
 */
export function ServersMenu({
  worktree,
  working,
  activity,
  onStart,
  onStop,
}: {
  worktree: Worktree;
  /** A start or stop is running in this worktree. */
  working: boolean;
  /** What the hub knows the servers are doing: a start, restart or stop in progress, or Kibana coming up. */
  activity: ServersActivity | undefined;
  onStart: () => void;
  onStop: () => void;
}) {
  const [open, setOpen] = useState(false);
  const allDown = !worktree.kibanaUp && worktree.esUp === false;
  const dockerDown = worktree.dockerUp === false;
  const comingUp = activity === 'starting' || activity === 'restarting';

  return (
    <EuiPopover
      isOpen={open}
      closePopover={() => setOpen(false)}
      anchorPosition="downRight"
      panelStyle={{ minWidth: 280 }}
      button={
        <EuiButtonEmpty size="s" iconType="chevronSingleDown" iconSide="right" onClick={() => setOpen((o) => !o)}>
          <EuiHealth color={activity ? 'warning' : worktree.kibanaUp ? 'success' : 'subdued'}>
            {activity ? ACTIVITY_LABEL[activity] : worktree.kibanaUp ? 'Kibana up' : 'Kibana down'}
          </EuiHealth>
        </EuiButtonEmpty>
      }
    >
      <EuiFlexGroup direction="column" gutterSize="s">
        <EuiFlexItem>
          <Status
            ok={worktree.kibanaUp}
            label="Kibana"
            busy={Boolean(activity)}
            note={activity ? ACTIVITY_NOTE[activity] : undefined}
          />
          {worktree.kibanaUp && (
            <EuiText size="xs">
              <a href={worktree.kibanaUrl} target="_blank" rel="noreferrer">
                Open Kibana
              </a>
            </EuiText>
          )}
        </EuiFlexItem>
        <EuiFlexItem>
          <Status ok={worktree.esUp} label="Elasticsearch" busy={Boolean(activity)} />
        </EuiFlexItem>
        <EuiFlexItem>
          <Status
            ok={worktree.dockerUp}
            label="Docker"
            problem="Serverless ES needs it. Start Rancher Desktop (or Docker Desktop) first."
          />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiFlexGroup gutterSize="s" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                fill={!worktree.kibanaUp && !comingUp}
                iconType={worktree.kibanaUp || comingUp ? 'refresh' : 'play'}
                isLoading={working}
                isDisabled={working || dockerDown}
                onClick={() => {
                  setOpen(false);
                  onStart();
                }}
              >
                {worktree.kibanaUp || comingUp ? 'Restart' : 'Start'}
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                color="text"
                iconType="stop"
                isDisabled={working || (allDown && !activity)}
                onClick={() => {
                  setOpen(false);
                  onStop();
                }}
              >
                Stop
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="xs" color="subdued">
            Output appears under Jobs. Needs a tmux session for this worktree.
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPopover>
  );
}
