import { useCallback, useEffect, useState } from 'react';
import { DEMO_MATCH_ID, fetchLeaderboard, fetchMyPredictions } from './api.js';
import AskPanel from './components/AskPanel.jsx';
import AuthPanel from './components/AuthPanel.jsx';
import BallFeed from './components/BallFeed.jsx';
import ChatPanel from './components/ChatPanel.jsx';
import Leaderboard from './components/Leaderboard.jsx';
import PredictionPanel from './components/PredictionPanel.jsx';
import Scoreboard from './components/Scoreboard.jsx';
import { useMatchStream } from './hooks/useMatchStream.js';

const AUTH_STORAGE_KEY = 'krikbuzz_auth';

const STATUS_LABELS = {
  connecting: 'Connecting',
  live: 'Live',
  reconnecting: 'Reconnecting…',
  error: 'Offline',
};

function readStoredAuth() {
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export default function App() {
  const {
    match,
    balls,
    loading,
    error,
    status,
    overEvent,
    chatMessages,
    chatLoading,
    chatError,
    retry,
  } = useMatchStream();
  const [auth, setAuth] = useState(readStoredAuth);
  const [leaderboard, setLeaderboard] = useState([]);
  const [myPredictions, setMyPredictions] = useState([]);

  const refreshPredictions = useCallback(async () => {
    try {
      const lb = await fetchLeaderboard(DEMO_MATCH_ID);
      setLeaderboard(lb);
    } catch {
      // keep existing leaderboard on transient error
    }

    if (auth?.token) {
      try {
        const mine = await fetchMyPredictions(DEMO_MATCH_ID, auth.token);
        setMyPredictions(mine);
      } catch {
        // keep existing picks
      }
    } else {
      setMyPredictions([]);
    }
  }, [auth?.token]);

  useEffect(() => {
    refreshPredictions();
  }, [refreshPredictions, overEvent]);

  function handleAuthChange(data) {
    setAuth(data);
    try {
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(data));
    } catch {
      // ignore storage errors
    }
  }

  function handleLogout() {
    setAuth(null);
    setMyPredictions([]);
    try {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <h1>Krikbuzz Live</h1>
        <span className={`status-pill status-${status}`}>
          <span className="status-dot" aria-hidden="true" />
          {STATUS_LABELS[status] ?? status}
        </span>
      </header>

      <main className="content">
        <AuthPanel auth={auth} onAuthChange={handleAuthChange} onLogout={handleLogout} />

        {loading && (
          <section className="card state-box" aria-label="Loading">
            <p>Loading match scoreboard…</p>
          </section>
        )}

        {!loading && error && !match && (
          <section className="card state-box state-error" role="alert">
            <p>{error}</p>
            <button type="button" className="btn" onClick={retry}>
              Retry
            </button>
          </section>
        )}

        {!loading && match && (
          <>
            {status === 'reconnecting' && (
              <p className="banner" role="status">
                Connection lost. Reconnecting to live feed…
              </p>
            )}
            <Scoreboard match={match} />
            <PredictionPanel
              match={match}
              auth={auth}
              myPredictions={myPredictions}
              onSubmitted={refreshPredictions}
            />
            <Leaderboard entries={leaderboard} />
            <AskPanel auth={auth} />
            <ChatPanel
              auth={auth}
              messages={chatMessages}
              loading={chatLoading}
              error={chatError}
            />
            <BallFeed balls={balls} />
          </>
        )}
      </main>
    </div>
  );
}
