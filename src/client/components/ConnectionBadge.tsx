import type { ConnectionState } from '../hooks/useLiveMatchSocket.js';

interface ConnectionBadgeProps {
  state: ConnectionState;
  reconnectAttempt: number;
}

const LABELS: Record<ConnectionState, string> = {
  live: 'Live',
  connecting: 'Connecting',
  reconnecting: 'Reconnecting',
  offline: 'Offline',
};

export function ConnectionBadge({ state, reconnectAttempt }: ConnectionBadgeProps) {
  const label =
    state === 'reconnecting' && reconnectAttempt > 0
      ? `Reconnecting (${reconnectAttempt})`
      : LABELS[state];

  return (
    <span className={`conn-badge conn-${state}`} role="status" aria-live="polite">
      <span className="status-dot" aria-hidden="true" />
      {label}
    </span>
  );
}
