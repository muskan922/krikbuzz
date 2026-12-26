import { FlameIcon, ZapIcon } from './Icons.js';

export type MajorEventKind = 'four' | 'six' | 'wicket' | 'innings';

export interface ActiveEventBanner {
  id: number;
  kind: MajorEventKind;
  title: string;
  subtitle: string;
}

interface EventBannerProps {
  event: ActiveEventBanner | null;
}

export function EventBanner({ event }: EventBannerProps) {
  if (!event) return null;

  return (
    <div
      key={event.id}
      className={`event-banner event-${event.kind}`}
      role="status"
      aria-live="polite"
    >
      <span className="event-icon" aria-hidden="true">
        {event.kind === 'six' || event.kind === 'four' ? <FlameIcon width={18} height={18} /> : <ZapIcon width={18} height={18} />}
      </span>
      <div className="event-text">
        <strong>{event.title}</strong>
        <span>{event.subtitle}</span>
      </div>
    </div>
  );
}
