import type { BallEvent } from '../../shared/types.js';

export type OutcomeTone = 'dot' | 'run' | 'four' | 'six' | 'wicket' | 'extra';

export function getOutcomeChipData(ball: BallEvent): {
  label: string;
  tone: OutcomeTone;
  ariaLabel: string;
} {
  if (ball.wicket) return { label: 'W', tone: 'wicket', ariaLabel: 'Wicket' };
  if (ball.extraType === 'wide') return { label: 'WD', tone: 'extra', ariaLabel: 'Wide ball' };
  if (ball.extraType === 'no_ball') {
    return {
      label: ball.runs > 0 ? `NB+${ball.runs}` : 'NB',
      tone: 'extra',
      ariaLabel: ball.runs > 0 ? `No ball plus ${ball.runs} runs` : 'No ball',
    };
  }
  if (ball.runs === 6) return { label: '6', tone: 'six', ariaLabel: 'Six runs' };
  if (ball.runs === 4) return { label: '4', tone: 'four', ariaLabel: 'Four runs' };
  if (ball.runs === 0) return { label: '0', tone: 'dot', ariaLabel: 'Dot ball' };
  return { label: String(ball.runs), tone: 'run', ariaLabel: `${ball.runs} run${ball.runs === 1 ? '' : 's'}` };
}

interface BallChipProps {
  ball: BallEvent;
  pop?: boolean;
  size?: 'sm' | 'md';
}

export function BallChip({ ball, pop = false, size = 'md' }: BallChipProps) {
  const chip = getOutcomeChipData(ball);
  return (
    <span
      className={`outcome-chip outcome-${chip.tone} chip-${size} ${pop ? 'chip-pop' : ''}`}
      aria-label={chip.ariaLabel}
    >
      {chip.label}
    </span>
  );
}
