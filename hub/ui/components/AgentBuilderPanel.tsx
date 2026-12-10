import { EuiButton, EuiButtonEmpty, EuiButtonIcon, EuiFlexItem, EuiHealth, EuiText } from '@elastic/eui';
import { STARTER_PROMPTS } from '../../core/starter-prompts.ts';
import type { AgentBuilderResult } from '../api.ts';
import { Info, Row, RowList } from './Row.tsx';

interface Props {
  worktree: string;
  result?: AgentBuilderResult;
  busy: boolean;
  onSetup: () => void;
}

/** The Chat in Kibana tab: set up the agent (safe to repeat), open the chat, copy a first question. */
export function AgentBuilderPanel({ worktree, result, busy, onSetup }: Props) {
  return (
    <>
      <RowList>
        <Row
          name="Kibana Data Hub agent"
          detail={
            result ? (
              <EuiHealth color="success">
                Ready in {result.worktree} · {result.tools.attached} tools
              </EuiHealth>
            ) : (
              <EuiText size="s" color="subdued">
                Not set up in {worktree} yet
              </EuiText>
            )
          }
          info={
            <Info label="What the setup does">
              <p>
                Adds an agent to Agent Builder in <strong>{worktree}</strong> that can run starter sets, break and fix
                Synthetics, check SLOs and rules, and clean up.
              </p>
              <p>Safe to press again: it repairs what is missing and never makes duplicates. Press it again after updating the hub, so the agent gets the new tools.</p>
              {result && (
                <p>
                  Last run: connector {result.connector.action}, {result.tools.created} tools newly imported, agent {result.agent.action}.
                </p>
              )}
            </Info>
          }
        >
          {result ? (
            <>
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty size="s" onClick={onSetup} isLoading={busy}>
                  Set up again
                </EuiButtonEmpty>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButton size="s" fill iconType="external" iconSide="right" href={result.url} target="_blank">
                  Open chat
                </EuiButton>
              </EuiFlexItem>
            </>
          ) : (
            <EuiFlexItem grow={false}>
              <EuiButton size="s" fill iconType="sparkles" onClick={onSetup} isLoading={busy}>
                Set up
              </EuiButton>
            </EuiFlexItem>
          )}
        </Row>
      </RowList>

      <RowList title="Try asking">
        {STARTER_PROMPTS.map((prompt) => (
          <div key={prompt} className="hub-row" style={{ padding: '6px 8px 6px 16px', display: 'flex', alignItems: 'center', gap: 8 }}>
            <EuiText size="s" style={{ flex: 1 }}>
              {prompt}
            </EuiText>
            <EuiButtonIcon
              iconType="copy"
              color="text"
              aria-label={`Copy: ${prompt}`}
              onClick={() => navigator.clipboard?.writeText(prompt).catch(() => {})}
            />
          </div>
        ))}
      </RowList>
    </>
  );
}
