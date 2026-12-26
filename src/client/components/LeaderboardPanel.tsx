import type { LeaderboardEntry } from '../../shared/types.js';

interface LeaderboardPanelProps {
  entries: LeaderboardEntry[];
  currentUserId: string | null;
}

export function LeaderboardPanel({ entries, currentUserId }: LeaderboardPanelProps) {
  return (
    <section className="panel" aria-label="Live leaderboard">
      <div className="panel-header">
        <h2>Leaderboard</h2>
        <span className="panel-meta">
          {entries.length > 0 ? `${entries.length} ranked` : 'Live updates'}
        </span>
      </div>

      {entries.length === 0 ? (
        <div className="state-box state-box-sm" role="status">
          No scored predictions yet. Pick the next over to climb the board.
        </div>
      ) : (
        <ol className="leaderboard-list">
          {entries.map((entry, idx) => {
            const isMe = currentUserId !== null && entry.userId === currentUserId;
            return (
              <li
                key={entry.userId}
                className={`leaderboard-row ${isMe ? 'leaderboard-row-me' : ''}`}
                aria-current={isMe ? 'true' : undefined}
              >
                <span className="lb-rank">#{idx + 1}</span>
                <div className="lb-user">
                  <span className="lb-name">
                    {entry.name}
                    {isMe && <span className="lb-you">You</span>}
                  </span>
                  <span className="lb-detail">
                    {entry.correctPredictions}/{entry.totalScoredPredictions} exact
                  </span>
                </div>
                <strong className="lb-points">{entry.totalPoints} pts</strong>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
