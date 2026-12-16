import { EuiButtonIcon, EuiFlexGroup, EuiFlexItem, EuiPanel, EuiPopover, EuiText, EuiTitle, useEuiTheme } from '@elastic/eui';
import { useState, type ReactNode } from 'react';

/**
 * The page's one building block: a bordered list of one-line rows. Name, a few words, actions.
 * Anything longer goes behind an info icon (`Info`), so the page stays scannable.
 */
export function RowList({ title, children }: { title?: string; children: ReactNode }) {
  const { euiTheme } = useEuiTheme();
  return (
    <>
      <style>{`.hub-row + .hub-row { border-top: ${euiTheme.border.thin}; }`}</style>
      {title && (
        <EuiTitle size="xxxs">
          <h3 style={{ margin: '16px 0 6px', textTransform: 'none' }}>{title}</h3>
        </EuiTitle>
      )}
      <EuiPanel hasBorder paddingSize="none">
        {children}
      </EuiPanel>
    </>
  );
}

export function Row({
  name,
  detail,
  info,
  children,
  highlight,
}: {
  name: ReactNode;
  detail?: ReactNode;
  info?: ReactNode;
  children?: ReactNode;
  highlight?: boolean;
}) {
  return (
    <div
      className="hub-row"
      style={{
        padding: '8px 16px',
        minHeight: 48,
        display: 'flex',
        alignItems: 'center',
        background: highlight ? 'rgba(11, 100, 221, 0.06)' : undefined,
      }}
    >
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false} style={{ minWidth: 200 }}>
          <EuiText size="s">
            <strong>{name}</strong>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem style={{ minWidth: 160 }}>
          {typeof detail === 'string' ? (
            <EuiText size="s" color="subdued">
              {detail}
            </EuiText>
          ) : (
            detail
          )}
        </EuiFlexItem>
        {info && <EuiFlexItem grow={false}>{info}</EuiFlexItem>}
        {children && (
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
              {children}
            </EuiFlexGroup>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    </div>
  );
}

/** The details of a row, one click away. */
export function Info({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <EuiPopover
      isOpen={open}
      closePopover={() => setOpen(false)}
      panelStyle={{ maxWidth: 420 }}
      button={<EuiButtonIcon iconType="info" color="text" aria-label={label} onClick={() => setOpen((o) => !o)} />}
    >
      <EuiText size="s">{children}</EuiText>
    </EuiPopover>
  );
}
