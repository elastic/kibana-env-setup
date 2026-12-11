import { useState } from 'react';
import { EuiButton, EuiButtonEmpty, EuiFlexGroup, EuiFlexItem, EuiHealth, EuiPopover, EuiText } from '@elastic/eui';
import type { Worktree } from '../api.ts';

/** One status line: a colour dot, the name and, when something is wrong, one plain sentence. */
function Status({ ok, label, problem }: { ok: boolean | undefined; label: string; problem?: string }) {
  if (ok === undefined) return null;
  return (
    <EuiHealth color={ok ? 'success' : 'danger'}>
      {label}
      {!ok && problem ? <EuiText size="xs" color="subdued">{problem}</EuiText> : null}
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
  onStart,
  onStop,
}: {
  worktree: Worktree;
  /** A start or stop is running in this worktree. */
  working: boolean;
  onStart: () => void;
  onStop: () => void;
}) {
  const [open, setOpen] = useState(false);
  const allDown = !worktree.kibanaUp && worktree.esUp === false;
  const dockerDown = worktree.dockerUp === false;

  return (
    <EuiPopover
      isOpen={open}
      closePopover={() => setOpen(false)}
      anchorPosition="downRight"
      panelStyle={{ minWidth: 280 }}
      button={
        <EuiButtonEmpty size="s" iconType="chevronSingleDown" iconSide="right" onClick={() => setOpen((o) => !o)}>
          <EuiHealth color={worktree.kibanaUp ? 'success' : 'subdued'}>{worktree.kibanaUp ? 'Kibana up' : 'Kibana down'}</EuiHealth>
        </EuiButtonEmpty>
      }
    >
      <EuiFlexGroup direction="column" gutterSize="s">
        <EuiFlexItem>
          <Status ok={worktree.kibanaUp} label="Kibana" />
          {worktree.kibanaUp && (
            <EuiText size="xs">
              <a href={worktree.kibanaUrl} target="_blank" rel="noreferrer">
                Open Kibana
              </a>
            </EuiText>
          )}
        </EuiFlexItem>
        <EuiFlexItem>
          <Status ok={worktree.esUp} label="Elasticsearch" />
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
                fill={!worktree.kibanaUp}
                iconType={worktree.kibanaUp ? 'refresh' : 'play'}
                isLoading={working}
                isDisabled={working || dockerDown}
                onClick={() => {
                  setOpen(false);
                  onStart();
                }}
              >
                {worktree.kibanaUp ? 'Restart' : 'Start'}
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                color="text"
                iconType="stop"
                isDisabled={working || allDown}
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
