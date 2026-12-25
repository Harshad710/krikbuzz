import { useState } from 'react';
import AuthPanel from './components/AuthPanel.jsx';
import BallFeed from './components/BallFeed.jsx';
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
  const { match, balls, loading, error, status, retry } = useMatchStream();
  const [auth, setAuth] = useState(readStoredAuth);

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
            <BallFeed balls={balls} />
          </>
        )}
      </main>
    </div>
  );
}
