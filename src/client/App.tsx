import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AuthResponse,
  BallEvent,
  ChatEvent,
  ChatMessageDto,
  InningsSummaryDto,
  InningsSummaryEvent,
  LeaderboardEntry,
  LeaderboardEvent,
  MatchSummary,
  PredictionDto,
  PredictionTarget,
} from '../shared/types.js';
import {
  getChatHistory,
  getInningsSummaries,
  getLeaderboard,
  getMatches,
  getMyPredictions,
  HttpError,
  simulateNextBall,
} from './api.js';
import { AskMatchPanel } from './components/AskMatchPanel.js';
import { AuthPanel } from './components/AuthPanel.js';
import { BallFeed } from './components/BallFeed.js';
import { ChatPanel } from './components/ChatPanel.js';
import { ConnectionBadge } from './components/ConnectionBadge.js';
import { EventBanner, type ActiveEventBanner } from './components/EventBanner.js';
import {
  ActivityIcon,
  BellIcon,
  BellOffIcon,
  MessageIcon,
  RefreshIcon,
  SparklesIcon,
  TrophyIcon,
  WifiOffIcon,
} from './components/Icons.js';
import { InningsSummaryCard } from './components/InningsSummaryCard.js';
import { LeaderboardPanel } from './components/LeaderboardPanel.js';
import { PredictionPanel } from './components/PredictionPanel.js';
import { ScoreCard } from './components/ScoreCard.js';
import { EmptyState, ScoreboardSkeleton } from './components/SkeletonCard.js';
import { useLiveMatchSocket } from './hooks/useLiveMatchSocket.js';
import {
  clearStoredAuth,
  loadCachedMatchSummary,
  loadStoredAuth,
  loadWicketNotifyPref,
  saveCachedMatchSummary,
  saveStoredAuth,
  saveWicketNotifyPref,
} from './storage.js';

const DEMO_MATCH_ID = 'demo';
const MAX_CHAT_MESSAGES = 100;

type MobileTab = 'balls' | 'chat' | 'board' | 'ask';

const MOBILE_TABS: Array<{ id: MobileTab; label: string }> = [
  { id: 'balls', label: 'Balls' },
  { id: 'chat', label: 'Chat' },
  { id: 'board', label: 'Board' },
  { id: 'ask', label: 'Ask AI' },
];

function supportsNotifications(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function App() {
  const [match, setMatch] = useState<MatchSummary | null>(() =>
    loadCachedMatchSummary<MatchSummary>(DEMO_MATCH_ID)
  );
  const [loadingMatch, setLoadingMatch] = useState(!match);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  const [auth, setAuth] = useState<AuthResponse | null>(() => loadStoredAuth());
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);

  const [nextTarget, setNextTarget] = useState<PredictionTarget | null>(null);
  const [myPredictions, setMyPredictions] = useState<PredictionDto[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageDto[]>([]);
  const [summaries, setSummaries] = useState<InningsSummaryDto[]>([]);

  const [activeTab, setActiveTab] = useState<MobileTab>('balls');
  const [eventBanner, setEventBanner] = useState<ActiveEventBanner | null>(null);
  const bannerTimerRef = useRef<number | null>(null);

  const [wicketNotifyEnabled, setWicketNotifyEnabled] = useState<boolean>(() =>
    loadWicketNotifyPref()
  );
  const [notifyStatus, setNotifyStatus] = useState<string | null>(null);

  const refreshTimerRef = useRef<number | null>(null);
  const authRef = useRef(auth);
  authRef.current = auth;
  const wicketNotifyRef = useRef(wicketNotifyEnabled);
  wicketNotifyRef.current = wicketNotifyEnabled;
  const initialMountTimeRef = useRef(Date.now());

  const showBanner = useCallback((banner: Omit<ActiveEventBanner, 'id'>, durationMs = 2400) => {
    setEventBanner({ ...banner, id: Date.now() + Math.floor(Math.random() * 1000) });
    if (bannerTimerRef.current !== null) {
      window.clearTimeout(bannerTimerRef.current);
    }
    bannerTimerRef.current = window.setTimeout(() => {
      setEventBanner(null);
      bannerTimerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current);
      }
    };
  }, []);

  const loadMatch = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await getMatches(signal);
      const found =
        response.matches.find((item) => item.id === DEMO_MATCH_ID) ?? response.matches[0] ?? null;
      if (found) {
        setMatch(found);
        saveCachedMatchSummary(found.id, found);
      }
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

  const handleUnauthorized = useCallback(() => {
    clearStoredAuth();
    setAuth(null);
    setMyPredictions([]);
    setSimError(null);
    setSessionNotice('Your session expired (server restarted or token invalid). Please log in again.');
  }, []);

  const loadUserPredictions = useCallback(async (matchId: string, token: string, signal?: AbortSignal) => {
    try {
      const data = await getMyPredictions(matchId, token, signal);
      setNextTarget(data.nextTarget);
      setMyPredictions(data.predictions);
    } catch (err) {
      if (signal?.aborted) return;
      if (err instanceof HttpError && err.status === 401) {
        handleUnauthorized();
      }
    }
  }, [handleUnauthorized]);

  const loadPublicSidePanels = useCallback(async (matchId: string, signal?: AbortSignal) => {
    try {
      const [lb, chat, sums] = await Promise.all([
        getLeaderboard(matchId, signal),
        getChatHistory(matchId, 50, signal),
        getInningsSummaries(matchId, signal),
      ]);
      setLeaderboard(lb.leaderboard);
      setChatMessages(chat.messages);
      setSummaries(sums.summaries);
    } catch {
      // Non-fatal on initial load or offline viewing.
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

  const handleBallReceived = useCallback(
    (ball: BallEvent) => {
      const ballTime = Date.parse(ball.createdAt);
      const isFreshLiveBall =
        Number.isFinite(ballTime) && ballTime >= initialMountTimeRef.current - 5000;

      if (isFreshLiveBall) {
        if (ball.wicket) {
          showBanner(
            {
              kind: 'wicket',
              title: 'WICKET!',
              subtitle: `${ball.batter} dismissed by ${ball.bowler} (${ball.score.runs}/${ball.score.wickets})`,
            },
            3000
          );
        } else if (ball.runs === 6) {
          showBanner(
            {
              kind: 'six',
              title: 'MAXIMUM · SIX!',
              subtitle: `${ball.batter} sends ${ball.bowler} over the rope`,
            },
            2200
          );
        } else if (ball.runs === 4) {
          showBanner(
            {
              kind: 'four',
              title: 'FOUR!',
              subtitle: `${ball.batter} finds the boundary off ${ball.bowler}`,
            },
            1800
          );
        }
      }

      if (
        ball.wicket &&
        isFreshLiveBall &&
        wicketNotifyRef.current &&
        supportsNotifications() &&
        Notification.permission === 'granted'
      ) {
        try {
          new Notification('WICKET! — Krikbuzz Live', {
            body: `${ball.commentary} (${ball.score.runs}/${ball.score.wickets} in ${ball.score.overs} ov)`,
            tag: `wicket-${ball.matchId}-${ball.seq}`,
            icon: '/icon.svg',
          });
        } catch {
          // Browser may restrict Notification constructor in some contexts.
        }
      }

      if (refreshTimerRef.current !== null) return;
      refreshTimerRef.current = window.setTimeout(() => {
        refreshTimerRef.current = null;
        void loadMatch();
        const currentAuth = authRef.current;
        if (currentAuth && match) {
          void loadUserPredictions(match.id, currentAuth.token);
        }
      }, 150);
    },
    [loadMatch, loadUserPredictions, match, showBanner]
  );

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

  const handleInningsSummaryReceived = useCallback(
    (event: InningsSummaryEvent) => {
      setSummaries((prev) => {
        const next: InningsSummaryDto = {
          matchId: event.matchId,
          innings: event.innings,
          highlights: event.highlights,
          createdAt: new Date().toISOString(),
        };
        return [next, ...prev.filter((item) => item.innings !== event.innings)].sort(
          (a, b) => b.innings - a.innings
        );
      });
      showBanner(
        {
          kind: 'innings',
          title: `INNINGS ${event.innings} COMPLETE`,
          subtitle: '3 grounded highlights are now ready below',
        },
        3600
      );
    },
    [showBanner]
  );

  const { balls, lastSeq, latestBallSeq, connectionState, socketError, reconnectAttempt, reconnectNow } =
    useLiveMatchSocket(match?.id ?? null, match?.lastSeq ?? null, {
      onBallReceived: handleBallReceived,
      onChatReceived: handleChatReceived,
      onLeaderboardReceived: handleLeaderboardReceived,
      onInningsSummaryReceived: handleInningsSummaryReceived,
    });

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

  const handleToggleWicketNotifications = async () => {
    setNotifyStatus(null);
    if (!supportsNotifications()) {
      setNotifyStatus('Notifications are not supported in this browser.');
      return;
    }

    if (wicketNotifyEnabled) {
      setWicketNotifyEnabled(false);
      saveWicketNotifyPref(false);
      return;
    }

    let permission = Notification.permission;
    if (permission === 'default') {
      permission = await Notification.requestPermission();
    }

    if (permission === 'granted') {
      setWicketNotifyEnabled(true);
      saveWicketNotifyPref(true);
    } else {
      setWicketNotifyEnabled(false);
      saveWicketNotifyPref(false);
      setNotifyStatus('Notification permission denied by browser.');
    }
  };

  const handleAuthenticated = useCallback((nextAuth: AuthResponse) => {
    saveStoredAuth(nextAuth);
    setAuth(nextAuth);
    setSimError(null);
    setSessionNotice(null);
  }, []);

  const handleLogout = useCallback(() => {
    clearStoredAuth();
    setAuth(null);
    setMyPredictions([]);
    setSimError(null);
    setSessionNotice(null);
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
      if (err instanceof HttpError && err.status === 401) {
        handleUnauthorized();
      } else {
        setSimError(err instanceof Error ? err.message : 'Could not simulate next ball.');
      }
    } finally {
      setSimulating(false);
    }
  }, [auth, match]);

  const latestBall = balls.length > 0 ? balls[balls.length - 1] : null;
  const isAdmin = auth?.user.role === 'admin';
  const effectiveConnection = isOffline ? 'offline' : connectionState;
  const activeTabIndex = MOBILE_TABS.findIndex((t) => t.id === activeTab);

  const liveScore = latestBall ? latestBall.score : match?.score;
  const liveInnings = latestBall ? latestBall.innings : match?.currentInnings ?? 1;
  const battingTeam = match ? (liveInnings % 2 === 1 ? match.teamA : match.teamB) : '';

  return (
    <div className="app-shell">
      <header className="top-bar sticky-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            KL
          </span>
          <div className="brand-text">
            <h1>Krikbuzz Live</h1>
            {match && liveScore ? (
              <p className="sticky-mini-score" aria-hidden="true">
                {battingTeam} <strong>{liveScore.runs}/{liveScore.wickets}</strong> ({liveScore.overs})
              </p>
            ) : (
              <p className="brand-sub">Stadium Match Centre</p>
            )}
          </div>
        </div>

        <div className="top-status">
          <ConnectionBadge state={effectiveConnection} reconnectAttempt={reconnectAttempt} />
          {lastSeq > 0 && <span className="seq-chip">#{lastSeq}</span>}
          {supportsNotifications() && (
            <button
              type="button"
              className={`btn btn-sm notify-btn ${wicketNotifyEnabled ? 'notify-on' : 'btn-secondary'}`}
              aria-pressed={wicketNotifyEnabled}
              aria-label={wicketNotifyEnabled ? 'Disable wicket alerts' : 'Enable wicket alerts'}
              onClick={() => void handleToggleWicketNotifications()}
            >
              {wicketNotifyEnabled ? <BellIcon width={14} height={14} /> : <BellOffIcon width={14} height={14} />}
              <span className="notify-label">{wicketNotifyEnabled ? 'Alerts ON' : 'Alerts'}</span>
            </button>
          )}
        </div>
      </header>

      <EventBanner event={eventBanner} />

      {sessionNotice && (
        <div className="info-banner" role="alert">
          <span>{sessionNotice}</span>
        </div>
      )}

      {notifyStatus && (
        <div className="info-banner" role="status">
          <span>{notifyStatus}</span>
        </div>
      )}

      {isOffline && (
        <div className="alert-banner" role="status">
          <span className="banner-with-icon">
            <WifiOffIcon width={16} height={16} />
            Offline — viewing cached scorecard and recent deliveries.
          </span>
        </div>
      )}

      {!isOffline && (loadError || socketError) && (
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
            <RefreshIcon width={14} height={14} />
            Retry
          </button>
        </div>
      )}

      {!isOffline && connectionState === 'reconnecting' && !socketError && (
        <div className="info-banner" role="status">
          Reconnecting… missed balls will replay automatically from seq #{lastSeq}.
        </div>
      )}

      {loadingMatch && !match ? (
        <main className="layout-grid">
          <div className="main-col">
            <ScoreboardSkeleton />
            <div className="panel">
              <BallFeed balls={[]} loading latestBallSeq={null} />
            </div>
          </div>
        </main>
      ) : !match ? (
        <main className="layout-grid">
          <div className="main-col">
            <EmptyState title="No live match found" description="Check back once a match goes live." />
          </div>
        </main>
      ) : (
        <main className="layout-grid">
          <div className="main-col">
            <ScoreCard
              match={match}
              balls={balls}
              latestBall={latestBall}
              latestBallSeq={latestBallSeq}
              isAdmin={isAdmin}
              simulating={simulating}
              simError={simError}
              onSimulateBall={() => void handleSimulateBall()}
            />

            <InningsSummaryCard summaries={summaries} />

            {/* Mobile-only quick prediction card right beneath scoreboard */}
            <div className="mobile-only-block">
              <PredictionPanel
                matchId={match.id}
                auth={auth}
                latestBall={latestBall}
                nextTarget={nextTarget}
                predictions={myPredictions}
                onPredictionSubmitted={handlePredictionSubmitted}
                onUnauthorized={handleUnauthorized}
              />
            </div>

            {/* Mobile segmented tabs with animated active pill */}
            <nav className="mobile-tabs" aria-label="Match centre sections">
              <div
                className="mobile-tab-indicator"
                style={{ transform: `translateX(${activeTabIndex * 100}%)` }}
                aria-hidden="true"
              />
              {MOBILE_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  className={`mobile-tab-btn ${activeTab === tab.id ? 'active' : ''}`}
                  onClick={() => setActiveTab(tab.id)}
                >
                  {tab.id === 'balls' && <ActivityIcon width={14} height={14} />}
                  {tab.id === 'chat' && <MessageIcon width={14} height={14} />}
                  {tab.id === 'board' && <TrophyIcon width={14} height={14} />}
                  {tab.id === 'ask' && <SparklesIcon width={14} height={14} />}
                  <span>{tab.label}</span>
                </button>
              ))}
            </nav>

            {/* Mobile tab panels (crossfade/slide) */}
            <div className="mobile-tab-stage">
              {activeTab === 'balls' && (
                <section className="panel panel-fade-in" aria-label="Ball-by-ball updates">
                  <div className="panel-header">
                    <h2 className="panel-title-icon">
                      <ActivityIcon width={16} height={16} className="icon-green" />
                      Ball-by-Ball
                    </h2>
                    <span className="panel-meta">
                      {balls.length > 0 ? `${balls.length} balls` : 'Awaiting feed'}
                    </span>
                  </div>
                  <BallFeed
                    balls={balls}
                    loading={loadingMatch || connectionState === 'connecting'}
                    latestBallSeq={latestBallSeq}
                  />
                </section>
              )}

              {activeTab === 'chat' && (
                <div className="panel-fade-in stack-gap">
                  <AuthPanel auth={auth} onAuthenticated={handleAuthenticated} onLogout={handleLogout} />
                  <ChatPanel
                    matchId={match.id}
                    auth={auth}
                    messages={chatMessages}
                    onMessageSent={appendChatMessage}
                    onUnauthorized={handleUnauthorized}
                  />
                </div>
              )}

              {activeTab === 'board' && (
                <div className="panel-fade-in stack-gap">
                  <LeaderboardPanel entries={leaderboard} currentUserId={auth?.user.id ?? null} />
                  <AuthPanel auth={auth} onAuthenticated={handleAuthenticated} onLogout={handleLogout} />
                </div>
              )}

              {activeTab === 'ask' && (
                <div className="panel-fade-in">
                  <AskMatchPanel matchId={match.id} />
                </div>
              )}
            </div>

            {/* Desktop main feed (always visible) */}
            <section className="panel desktop-only-block" aria-label="Ball-by-ball updates">
              <div className="panel-header">
                <h2 className="panel-title-icon">
                  <ActivityIcon width={16} height={16} className="icon-green" />
                  Ball-by-Ball
                </h2>
                <span className="panel-meta">
                  {balls.length > 0 ? `${balls.length} deliveries` : 'Awaiting feed'}
                </span>
              </div>
              <BallFeed
                balls={balls}
                loading={loadingMatch || connectionState === 'connecting'}
                latestBallSeq={latestBallSeq}
              />
            </section>
          </div>

          {/* Desktop sticky right rail (all interactive cards visible simultaneously) */}
          <aside className="side-col desktop-only-flex" aria-label="Predictions, account, leaderboard, chat, and Q&A">
            <AuthPanel auth={auth} onAuthenticated={handleAuthenticated} onLogout={handleLogout} />

            <PredictionPanel
              matchId={match.id}
              auth={auth}
              latestBall={latestBall}
              nextTarget={nextTarget}
              predictions={myPredictions}
              onPredictionSubmitted={handlePredictionSubmitted}
              onUnauthorized={handleUnauthorized}
            />

            <LeaderboardPanel entries={leaderboard} currentUserId={auth?.user.id ?? null} />

            <ChatPanel
              matchId={match.id}
              auth={auth}
              messages={chatMessages}
              onMessageSent={appendChatMessage}
              onUnauthorized={handleUnauthorized}
            />

            <AskMatchPanel matchId={match.id} />
          </aside>
        </main>
      )}
    </div>
  );
}
