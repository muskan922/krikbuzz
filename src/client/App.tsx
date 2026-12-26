import { useCallback, useEffect, useRef, useState } from 'react';
import type { AuthResponse, MatchSummary } from '../shared/types.js';
import { getMatches, simulateNextBall } from './api.js';
import { AuthPanel } from './components/AuthPanel.js';
import { BallFeed } from './components/BallFeed.js';
import { ConnectionBadge } from './components/ConnectionBadge.js';
import { ScoreCard } from './components/ScoreCard.js';
import { useLiveMatchSocket } from './hooks/useLiveMatchSocket.js';
import { clearStoredAuth, loadStoredAuth, saveStoredAuth } from './storage.js';

const DEMO_MATCH_ID = 'demo';

export function App() {
  const [match, setMatch] = useState<MatchSummary | null>(null);
  const [loadingMatch, setLoadingMatch] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [auth, setAuth] = useState<AuthResponse | null>(() => loadStoredAuth());
  const [simulating, setSimulating] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);

  const refreshTimerRef = useRef<number | null>(null);

  const loadMatch = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await getMatches(signal);
      const found = response.matches.find((item) => item.id === DEMO_MATCH_ID) ?? response.matches[0] ?? null;
      setMatch(found);
      setLoadError(null);
    } catch (err) {
      if (signal?.aborted) return;
      setLoadError(err instanceof Error ? err.message : 'Unable to load match details.');
    } finally {
      if (!signal?.aborted) {
        setLoadingMatch(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadMatch(controller.signal);
    return () => {
      controller.abort();
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
    };
  }, [loadMatch]);

  // Refresh match summary (current batters/bowler) smoothly after each live ball.
  const handleBallReceived = useCallback(() => {
    if (refreshTimerRef.current !== null) return;
    refreshTimerRef.current = window.setTimeout(() => {
      refreshTimerRef.current = null;
      void loadMatch();
    }, 150);
  }, [loadMatch]);

  const { balls, lastSeq, latestBallSeq, connectionState, socketError, reconnectAttempt, reconnectNow } =
    useLiveMatchSocket(match?.id ?? null, match?.lastSeq ?? null, handleBallReceived);

  const handleAuthenticated = useCallback((nextAuth: AuthResponse) => {
    saveStoredAuth(nextAuth);
    setAuth(nextAuth);
    setSimError(null);
  }, []);

  const handleLogout = useCallback(() => {
    clearStoredAuth();
    setAuth(null);
    setSimError(null);
  }, []);

  const handleSimulateBall = useCallback(async () => {
    if (!auth || !match) return;
    setSimulating(true);
    setSimError(null);
    try {
      await simulateNextBall(match.id, auth.token);
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Could not simulate next ball.');
    } finally {
      setSimulating(false);
    }
  }, [auth, match]);

  const latestBall = balls.length > 0 ? balls[balls.length - 1] : null;
  const isAdmin = auth?.user.role === 'admin';

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            KL
          </span>
          <div>
            <h1>Krikbuzz Live</h1>
            <p className="brand-sub">Live Match Centre</p>
          </div>
        </div>

        <div className="top-status">
          <ConnectionBadge state={connectionState} reconnectAttempt={reconnectAttempt} />
          {lastSeq > 0 && <span className="seq-chip">Seq #{lastSeq}</span>}
        </div>
      </header>

      {(loadError || socketError) && (
        <div className="alert-banner" role="alert">
          <span>{loadError ?? socketError}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              void loadMatch();
              reconnectNow();
            }}
          >
            Reconnect
          </button>
        </div>
      )}

      {connectionState === 'reconnecting' && !socketError && (
        <div className="info-banner" role="status">
          Reconnecting to live stream… missed balls will replay automatically from seq #{lastSeq}.
        </div>
      )}

      <main className="layout-grid">
        <div className="main-col">
          {loadingMatch && !match ? (
            <div className="state-box" role="status">
              Loading live match centre...
            </div>
          ) : !match ? (
            <div className="state-box" role="status">
              No live match available.
            </div>
          ) : (
            <>
              <ScoreCard
                match={match}
                latestBall={latestBall}
                isAdmin={isAdmin}
                simulating={simulating}
                simError={simError}
                onSimulateBall={() => void handleSimulateBall()}
              />

              <section className="panel" aria-label="Ball-by-ball updates">
                <div className="panel-header">
                  <h2>Ball-by-Ball</h2>
                  <span className="panel-meta">
                    {balls.length > 0 ? `${balls.length} deliveries loaded` : 'Awaiting feed'}
                  </span>
                </div>
                <BallFeed
                  balls={balls}
                  loading={loadingMatch || connectionState === 'connecting'}
                  latestBallSeq={latestBallSeq}
                />
              </section>
            </>
          )}
        </div>

        <aside className="side-col" aria-label="Account and controls">
          <AuthPanel auth={auth} onAuthenticated={handleAuthenticated} onLogout={handleLogout} />
        </aside>
      </main>
    </div>
  );
}
