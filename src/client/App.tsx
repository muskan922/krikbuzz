import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AuthResponse,
  ChatEvent,
  ChatMessageDto,
  LeaderboardEntry,
  LeaderboardEvent,
  MatchSummary,
  PredictionDto,
  PredictionTarget,
} from '../shared/types.js';
import {
  getChatHistory,
  getLeaderboard,
  getMatches,
  getMyPredictions,
  simulateNextBall,
} from './api.js';
import { AuthPanel } from './components/AuthPanel.js';
import { BallFeed } from './components/BallFeed.js';
import { ChatPanel } from './components/ChatPanel.js';
import { ConnectionBadge } from './components/ConnectionBadge.js';
import { LeaderboardPanel } from './components/LeaderboardPanel.js';
import { PredictionPanel } from './components/PredictionPanel.js';
import { ScoreCard } from './components/ScoreCard.js';
import { useLiveMatchSocket } from './hooks/useLiveMatchSocket.js';
import { clearStoredAuth, loadStoredAuth, saveStoredAuth } from './storage.js';

const DEMO_MATCH_ID = 'demo';
const MAX_CHAT_MESSAGES = 100;

export function App() {
  const [match, setMatch] = useState<MatchSummary | null>(null);
  const [loadingMatch, setLoadingMatch] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [auth, setAuth] = useState<AuthResponse | null>(() => loadStoredAuth());
  const [simulating, setSimulating] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);

  const [nextTarget, setNextTarget] = useState<PredictionTarget | null>(null);
  const [myPredictions, setMyPredictions] = useState<PredictionDto[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageDto[]>([]);

  const refreshTimerRef = useRef<number | null>(null);
  const authRef = useRef(auth);
  authRef.current = auth;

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

  const loadUserPredictions = useCallback(async (matchId: string, token: string, signal?: AbortSignal) => {
    try {
      const data = await getMyPredictions(matchId, token, signal);
      setNextTarget(data.nextTarget);
      setMyPredictions(data.predictions);
    } catch {
      // Non-fatal; predictions refresh again on next ball/auth action.
    }
  }, []);

  const loadPublicSidePanels = useCallback(async (matchId: string, signal?: AbortSignal) => {
    try {
      const [lb, chat] = await Promise.all([
        getLeaderboard(matchId, signal),
        getChatHistory(matchId, 50, signal),
      ]);
      setLeaderboard(lb.leaderboard);
      setChatMessages(chat.messages);
    } catch {
      // Non-fatal on initial load.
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

  useEffect(() => {
    if (!match) return;
    const controller = new AbortController();
    void loadPublicSidePanels(match.id, controller.signal);
    return () => controller.abort();
  }, [match?.id, loadPublicSidePanels]);

  useEffect(() => {
    if (!match || !auth) {
      setMyPredictions([]);
      // Keep a sensible default target estimate for guests based on match state.
      if (match) {
        const currentOver = Math.floor(match.score.legalBalls / 6);
        const started = match.score.legalBalls % 6 > 0;
        setNextTarget({
          innings: match.currentInnings,
          over: started ? currentOver + 1 : currentOver,
          locked: false,
        });
      }
      return;
    }

    const controller = new AbortController();
    void loadUserPredictions(match.id, auth.token, controller.signal);
    return () => controller.abort();
  }, [match?.id, auth?.token, loadUserPredictions]);

  const appendChatMessage = useCallback((msg: ChatMessageDto) => {
    setChatMessages((prev) => {
      if (prev.some((item) => item.id === msg.id)) return prev;
      return [...prev, msg].slice(-MAX_CHAT_MESSAGES);
    });
  }, []);

  const handleBallReceived = useCallback(() => {
    if (refreshTimerRef.current !== null) return;
    refreshTimerRef.current = window.setTimeout(() => {
      refreshTimerRef.current = null;
      void loadMatch();
      const currentAuth = authRef.current;
      if (currentAuth && match) {
        void loadUserPredictions(match.id, currentAuth.token);
      } else if (match) {
        setMatch((currentMatch) => {
          if (!currentMatch) return currentMatch;
          const over = Math.floor(currentMatch.score.legalBalls / 6);
          const started = currentMatch.score.legalBalls % 6 > 0;
          setNextTarget({
            innings: currentMatch.currentInnings,
            over: started ? over + 1 : over,
            locked: false,
          });
          return currentMatch;
        });
      }
    }, 150);
  }, [loadMatch, loadUserPredictions, match]);

  const handleChatReceived = useCallback(
    (event: ChatEvent) => {
      appendChatMessage({
        id: event.id,
        matchId: event.matchId,
        user: event.user,
        text: event.text,
        createdAt: event.createdAt,
      });
    },
    [appendChatMessage]
  );

  const handleLeaderboardReceived = useCallback(
    (event: LeaderboardEvent) => {
      setLeaderboard(event.leaderboard);
      const currentAuth = authRef.current;
      if (currentAuth && match) {
        void loadUserPredictions(match.id, currentAuth.token);
      }
    },
    [loadUserPredictions, match]
  );

  const { balls, lastSeq, latestBallSeq, connectionState, socketError, reconnectAttempt, reconnectNow } =
    useLiveMatchSocket(match?.id ?? null, match?.lastSeq ?? null, {
      onBallReceived: handleBallReceived,
      onChatReceived: handleChatReceived,
      onLeaderboardReceived: handleLeaderboardReceived,
    });

  // Update guest target prediction label immediately from incoming balls too.
  useEffect(() => {
    if (auth || balls.length === 0) return;
    const newest = balls[balls.length - 1];
    const isOverCompleted = newest.legalBall && newest.score.legalBalls % 6 === 0;
    setNextTarget({
      innings: newest.innings,
      over: isOverCompleted ? newest.score.legalBalls / 6 : newest.over + 1,
      locked: false,
    });
  }, [auth, balls]);

  const handleAuthenticated = useCallback((nextAuth: AuthResponse) => {
    saveStoredAuth(nextAuth);
    setAuth(nextAuth);
    setSimError(null);
  }, []);

  const handleLogout = useCallback(() => {
    clearStoredAuth();
    setAuth(null);
    setMyPredictions([]);
    setSimError(null);
  }, []);

  const handlePredictionSubmitted = useCallback((prediction: PredictionDto) => {
    setMyPredictions((prev) => [prediction, ...prev.filter((p) => p.id !== prediction.id)]);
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

              <PredictionPanel
                matchId={match.id}
                auth={auth}
                latestBall={latestBall}
                nextTarget={nextTarget}
                predictions={myPredictions}
                onPredictionSubmitted={handlePredictionSubmitted}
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

        <aside className="side-col" aria-label="Account, leaderboard, and fan chat">
          <AuthPanel auth={auth} onAuthenticated={handleAuthenticated} onLogout={handleLogout} />

          <LeaderboardPanel entries={leaderboard} currentUserId={auth?.user.id ?? null} />

          {match && (
            <ChatPanel
              matchId={match.id}
              auth={auth}
              messages={chatMessages}
              onMessageSent={appendChatMessage}
            />
          )}
        </aside>
      </main>
    </div>
  );
}
