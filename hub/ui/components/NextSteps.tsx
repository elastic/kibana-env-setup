import { EuiLink, EuiText } from '@elastic/eui';
import type { Link } from '../api.ts';

/** The hub's "what can I do now" suggestions, plus links into Kibana. Shown wherever a result appears. */
export function NextSteps({ steps, links }: { steps: string[]; links?: Link[] }) {
  if (!steps.length && !links?.length) return null;
  return (
    <EuiText size="s">
      {steps.length > 0 && (
        <>
          <strong>Next steps</strong>
          <ul>
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ul>
        </>
      )}
      {links && links.length > 0 && (
        <>
          <strong>Open in Kibana</strong>
          <ul>
            {links.map((link) => (
              <li key={link.url}>
                <EuiLink href={link.url} target="_blank" external>
                  {link.label}
                </EuiLink>
              </li>
            ))}
          </ul>
        </>
      )}
    </EuiText>
  );
}
