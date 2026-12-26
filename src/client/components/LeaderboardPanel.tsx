import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LeaderboardEntry } from '../../shared/types.js';
import { ArrowDownIcon, ArrowUpIcon, TrophyIcon } from './Icons.js';
import { EmptyState } from './SkeletonCard.js';

type RankDelta = 'up' | 'down' | 'same';

const LeaderboardRow = memo(function LeaderboardRow({
  entry,
  rank,
  isMe,
  delta,
  rowRef,
}: {
  entry: LeaderboardEntry;
  rank: number;
  isMe: boolean;
  delta: RankDelta;
  rowRef: (el: HTMLLIElement | null) => void;
}) {
  const medalClass = rank === 1 ? 'lb-gold' : rank === 2 ? 'lb-silver' : rank === 3 ? 'lb-bronze' : '';

  return (
    <li
      ref={rowRef}
      className={`leaderboard-row ${medalClass} ${isMe ? 'leaderboard-row-me' : ''} ${
        delta === 'up' ? 'lb-move-up' : ''
      }`}
      aria-current={isMe ? 'true' : undefined}
    >
      <span className={`lb-rank ${medalClass}`}>#{rank}</span>
      <div className="lb-user">
        <span className="lb-name">
          {entry.name}
          {isMe && <span className="lb-you">You</span>}
        </span>
        <span className="lb-detail">
          {entry.correctPredictions}/{entry.totalScoredPredictions} exact
        </span>
      </div>
      <div className="lb-score-col">
        {delta === 'up' && (
          <span className="rank-delta delta-up" aria-label="Moved up">
            <ArrowUpIcon width={12} height={12} />
          </span>
        )}
        {delta === 'down' && (
          <span className="rank-delta delta-down" aria-label="Moved down">
            <ArrowDownIcon width={12} height={12} />
          </span>
        )}
        <strong key={entry.totalPoints} className="lb-points points-pop">
          {entry.totalPoints} pts
        </strong>
      </div>
    </li>
  );
});

interface LeaderboardPanelProps {
  entries: LeaderboardEntry[];
  currentUserId: string | null;
}

export function LeaderboardPanel({ entries, currentUserId }: LeaderboardPanelProps) {
  const prevRanksRef = useRef<Map<string, number>>(new Map());
  const prevTopsRef = useRef<Map<string, number>>(new Map());
  const rowElementsRef = useRef<Map<string, HTMLLIElement>>(new Map());
  const [deltas, setDeltas] = useState<Map<string, RankDelta>>(new Map());

  useEffect(() => {
    const nextDeltas = new Map<string, RankDelta>();
    entries.forEach((entry, index) => {
      const prevRank = prevRanksRef.current.get(entry.userId);
      const currentRank = index + 1;
      if (prevRank === undefined || prevRank === currentRank) {
        nextDeltas.set(entry.userId, 'same');
      } else {
        nextDeltas.set(entry.userId, currentRank < prevRank ? 'up' : 'down');
      }
    });

    const nextRanks = new Map<string, number>();
    entries.forEach((entry, index) => nextRanks.set(entry.userId, index + 1));
    prevRanksRef.current = nextRanks;
    setDeltas(nextDeltas);
  }, [entries]);

  // Lightweight GPU-only FLIP rank reorder animation (respects prefers-reduced-motion).
  useLayoutEffect(() => {
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const nextTops = new Map<string, number>();
    rowElementsRef.current.forEach((el, userId) => {
      const nextTop = el.getBoundingClientRect().top;
      nextTops.set(userId, nextTop);

      if (reduceMotion) return;
      const prevTop = prevTopsRef.current.get(userId);
      if (prevTop === undefined) return;

      const deltaY = prevTop - nextTop;
      if (Math.abs(deltaY) < 1) return;

      el.style.transition = 'none';
      el.style.transform = `translateY(${deltaY}px)`;
      void el.offsetHeight;
      el.style.transition = 'transform 300ms cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.transform = 'translateY(0)';
    });

    prevTopsRef.current = nextTops;
  }, [entries]);

  return (
    <section className="panel" aria-label="Live leaderboard">
      <div className="panel-header">
        <h2 className="panel-title-icon">
          <TrophyIcon width={16} height={16} className="icon-gold" />
          Leaderboard
        </h2>
        <span className="panel-meta">
          {entries.length > 0 ? `${entries.length} ranked` : 'Live updates'}
        </span>
      </div>

      {entries.length === 0 ? (
        <EmptyState
          title="No rankings yet"
          description="Predict the next over to score points and appear on the board."
        />
      ) : (
        <ol className="leaderboard-list">
          {entries.map((entry, idx) => (
            <LeaderboardRow
              key={entry.userId}
              entry={entry}
              rank={idx + 1}
              isMe={currentUserId !== null && entry.userId === currentUserId}
              delta={deltas.get(entry.userId) ?? 'same'}
              rowRef={(el) => {
                if (el) rowElementsRef.current.set(entry.userId, el);
                else rowElementsRef.current.delete(entry.userId);
              }}
            />
          ))}
        </ol>
      )}
    </section>
  );
}
