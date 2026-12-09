import { EuiButton, EuiButtonIcon, EuiCallOut, EuiFlexGroup, EuiFlexItem, EuiPanel, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { STARTER_PROMPTS } from '../../core/starter-prompts.ts';
import type { AgentBuilderResult } from '../api.ts';
import { NextSteps } from './NextSteps.tsx';

interface Props {
  worktree: string;
  result?: AgentBuilderResult;
  busy: boolean;
  onSetup: () => void;
}

/** One click: connector, tools and agent in this worktree's Kibana. Safe to press again. */
export function AgentBuilderPanel({ worktree, result, busy, onSetup }: Props) {
  return (
    <EuiPanel hasBorder paddingSize="m">
      <EuiTitle size="xs">
        <h3>Chat with the hub in Kibana</h3>
      </EuiTitle>
      <EuiSpacer size="xs" />
      <EuiText size="s" color="subdued">
        <p>
          Adds an agent to Agent Builder in <strong>{worktree}</strong> that can run starter sets, check their SLOs and rules, and
          clean up. Safe to press again: it repairs what is missing and never duplicates.
        </p>
      </EuiText>
      <EuiSpacer size="s" />
      <EuiButton size="s" iconType="sparkles" isLoading={busy} onClick={onSetup}>
        {result ? 'Set up again' : `Set up Agent Builder in ${worktree}`}
      </EuiButton>
      <EuiSpacer size="m" />
      <EuiText size="s">
        <strong>Not sure what to ask? Copy one and paste it into the chat:</strong>
      </EuiText>
      <EuiSpacer size="xs" />
      {STARTER_PROMPTS.map((prompt) => (
        <EuiFlexGroup key={prompt} gutterSize="xs" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonIcon
              iconType="copy"
              aria-label={`Copy: ${prompt}`}
              onClick={() => navigator.clipboard?.writeText(prompt).catch(() => {})}
            />
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiText size="s">{prompt}</EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      ))}
      {result && (
        <>
          <EuiSpacer size="s" />
          <EuiCallOut size="s" color="success" iconType="check" title={`Ready: agent "${result.agent.name}" in ${result.worktree}`}>
            <EuiText size="s">
              <p>
                Connector {result.connector.action}, {result.tools.attached} tools attached
                {result.tools.created > 0 ? ` (${result.tools.created} newly imported)` : ''}, agent {result.agent.action}.{' '}
                <a href={result.url} target="_blank" rel="noreferrer">
                  Chat with the agent
                </a>
              </p>
            </EuiText>
            <NextSteps steps={result.nextSteps} />
          </EuiCallOut>
        </>
      )}
    </EuiPanel>
  );
}
