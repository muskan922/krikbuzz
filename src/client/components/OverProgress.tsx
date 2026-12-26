import type { BallEvent } from '../../shared/types.js';
import { getOutcomeChipData } from './BallChip.js';

interface OverProgressProps {
  balls: BallEvent[];
  innings: number;
  legalBallsInInnings: number;
}

export function OverProgress({ balls, innings, legalBallsInInnings }: OverProgressProps) {
  const legalCompletedInCurrentOver = legalBallsInInnings % 6;
  const activeOver = Math.floor(legalBallsInInnings / 6);

  // If the over just finished (e.g. 1.0, 2.0), show the completed 6 legal balls briefly.
  const displayOver =
    legalBallsInInnings > 0 && legalCompletedInCurrentOver === 0 ? activeOver - 1 : activeOver;

  const overDeliveries = balls.filter((b) => b.innings === innings && b.over === displayOver);
  const legalDeliveries = overDeliveries.filter((b) => b.legalBall);
  const slots = [0, 1, 2, 3, 4, 5];

  return (
    <div className="over-progress" aria-label={`Over ${displayOver + 1} progress`}>
      <span className="over-progress-label">This over ({displayOver + 1})</span>
      <div className="over-dots">
        {slots.map((slotIndex) => {
          const delivery = legalDeliveries[slotIndex];
          if (!delivery) {
            const isNext = slotIndex === legalDeliveries.length;
            return (
              <span
                key={slotIndex}
                className={`over-dot ${isNext ? 'over-dot-next' : 'over-dot-empty'}`}
                aria-hidden="true"
              />
            );
          }
          const chip = getOutcomeChipData(delivery);
          return (
            <span
              key={delivery.seq}
              className={`over-dot over-dot-filled over-dot-${chip.tone}`}
              title={`${delivery.over}.${delivery.ballInOver}: ${chip.ariaLabel}`}
            >
              {chip.label}
            </span>
          );
        })}
      </div>
    </div>
  );
}
