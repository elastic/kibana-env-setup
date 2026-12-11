import { useState } from 'react';
import { EuiButton, EuiButtonEmpty, EuiFlexGroup, EuiFlexItem, EuiHealth, EuiPopover, EuiText } from '@elastic/eui';
import type { Worktree } from '../api.ts';

/** One status line: a colour dot, the name and, when something is wrong, one plain sentence. */
function Status({
  ok,
  label,
  problem,
  starting,
  startingNote,
}: {
  ok: boolean | undefined;
  label: string;
  problem?: string;
  /** On its way up: a warning dot instead of the red one, and no problem text. */
  starting?: boolean;
  /** Say it in words too (once per menu, not on every line). */
  startingNote?: boolean;
}) {
  if (ok === undefined) return null;
  const note = starting ? (startingNote ? 'Starting. The first start can take several minutes.' : undefined) : !ok ? problem : undefined;
  return (
    <EuiHealth color={ok ? 'success' : starting ? 'warning' : 'danger'}>
      {label}
      {note ? <EuiText size="xs" color="subdued">{note}</EuiText> : null}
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
  starting,
  onStart,
  onStop,
}: {
  worktree: Worktree;
  /** A start or stop is running in this worktree. */
  working: boolean;
  /** A start launched fine and Kibana is not answering yet. */
  starting: boolean;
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
          <EuiHealth color={worktree.kibanaUp ? 'success' : starting ? 'warning' : 'subdued'}>
            {worktree.kibanaUp ? 'Kibana up' : starting ? 'Kibana starting…' : 'Kibana down'}
          </EuiHealth>
        </EuiButtonEmpty>
      }
    >
      <EuiFlexGroup direction="column" gutterSize="s">
        <EuiFlexItem>
          <Status ok={worktree.kibanaUp} label="Kibana" starting={starting} startingNote />
          {worktree.kibanaUp && (
            <EuiText size="xs">
              <a href={worktree.kibanaUrl} target="_blank" rel="noreferrer">
                Open Kibana
              </a>
            </EuiText>
          )}
        </EuiFlexItem>
        <EuiFlexItem>
          <Status ok={worktree.esUp} label="Elasticsearch" starting={starting} />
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
                fill={!worktree.kibanaUp && !starting}
                iconType={worktree.kibanaUp || starting ? 'refresh' : 'play'}
                isLoading={working}
                isDisabled={working || dockerDown}
                onClick={() => {
                  setOpen(false);
                  onStart();
                }}
              >
                {worktree.kibanaUp || starting ? 'Restart' : 'Start'}
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                color="text"
                iconType="stop"
                isDisabled={working || (allDown && !starting)}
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
