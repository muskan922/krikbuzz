import type { InningsSummaryDto } from '../../shared/types.js';
import { FlameIcon } from './Icons.js';

interface InningsSummaryCardProps {
  summaries: InningsSummaryDto[];
}

export function InningsSummaryCard({ summaries }: InningsSummaryCardProps) {
  if (summaries.length === 0) return null;

  const latest = summaries[0];

  return (
    <section
      key={`sum-${latest.innings}`}
      className="panel summary-panel card-pop-in"
      aria-label={`Innings ${latest.innings} summary`}
    >
      <div className="panel-header">
        <h2 className="panel-title-icon">
          <FlameIcon width={16} height={16} className="icon-gold" />
          Innings {latest.innings} Summary
        </h2>
        <span className="grounded-badge">3 Highlights</span>
      </div>

      <ol className="summary-list">
        {latest.highlights.map((highlight, idx) => (
          <li key={`${latest.innings}-${idx}`} className="summary-item">
            <span className="summary-index" aria-hidden="true">
              {idx + 1}
            </span>
            <span>{highlight}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
