import { useCallback, useEffect, useRef, useState } from 'react';
import type { BallEvent, MatchSummary } from '../shared/types.js';
import { getHealth, getMatchBalls, getMatches } from './api.js';
import { BallFeed } from './components/BallFeed.js';
import { ScoreCard } from './components/ScoreCard.js';

const POLL_INTERVAL_MS = 2500;
const MAX_KEPT_BALLS = 200;

export function App() {
  const [apiHealth, setApiHealth] = useState<'loading' | 'ok' | 'error'>('loading');
  const [demoMatch, setDemoMatch] = useState<MatchSummary | null>(null);
  const [balls, setBalls] = useState<BallEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const lastSeqRef = useRef(0);

  const pollOnce = useCallback(async (signal?: AbortSignal) => {
    try {
      const [healthRes, matchesRes] = await Promise.all([getHealth(signal), getMatches(signal)]);
      setApiHealth(healthRes.status === 'ok' ? 'ok' : 'error');

      const foundDemo = matchesRes.matches.find((match) => match.id === 'demo') ?? matchesRes.matches[0] ?? null;
      setDemoMatch(foundDemo);

      if (foundDemo) {
        const ballsRes = await getMatchBalls(foundDemo.id, lastSeqRef.current, signal);
        if (ballsRes.balls.length > 0) {
          const newestSeq = ballsRes.balls[ballsRes.balls.length - 1].seq;
          lastSeqRef.current = Math.max(lastSeqRef.current, newestSeq);
          setBalls((prev) => {
            const seen = new Set(prev.map((item) => item.seq));
            const merged = [...prev];
            for (const ball of ballsRes.balls) {
              if (!seen.has(ball.seq)) merged.push(ball);
            }
            return merged.slice(-MAX_KEPT_BALLS);
          });
        }
      }

      setError(null);
      setLastUpdated(new Date().toLocaleTimeString());
    } catch (err) {
      if (signal?.aborted) return;
      setApiHealth('error');
      setError(err instanceof Error ? err.message : 'Unable to reach server.');
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void pollOnce(controller.signal);

    const timer = window.setInterval(() => {
      void pollOnce(controller.signal);
    }, POLL_INTERVAL_MS);

    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [pollOnce]);

  const latestBall = balls.length > 0 ? balls[balls.length - 1] : null;

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            KL
          </span>
          <div>
            <h1>Krikbuzz Live</h1>
            <p className="brand-sub">Part 1 · REST Polling Shell</p>
          </div>
        </div>

        <div className="health-group" aria-live="polite">
          <span className={`health-chip health-${apiHealth}`}>
            <span className="status-dot" aria-hidden="true" />
            API: {apiHealth === 'ok' ? 'OK' : apiHealth === 'loading' ? 'Checking...' : 'Offline'}
          </span>
          {lastUpdated && <span className="updated-text">Updated {lastUpdated}</span>}
        </div>
      </header>

      <main className="main-content">
        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button type="button" className="retry-btn" onClick={() => void pollOnce()}>
              Retry
            </button>
          </div>
        )}

        {loading && !demoMatch ? (
          <div className="state-box" role="status">
            Connecting to Krikbuzz Live server...
          </div>
        ) : !demoMatch ? (
          <div className="state-box" role="status">
            No live matches found.
          </div>
        ) : (
          <>
            <ScoreCard match={demoMatch} latestBall={latestBall} />

            <section className="panel" aria-label="Ball by ball feed">
              <div className="panel-header">
                <h3>Ball-by-Ball</h3>
                <span className="panel-meta">
                  {balls.length > 0 ? `Latest seq #${lastSeqRef.current}` : 'Polling every 2.5s'}
                </span>
              </div>
              <BallFeed balls={balls} loading={loading} />
            </section>
          </>
        )}
      </main>
    </div>
  );
}
