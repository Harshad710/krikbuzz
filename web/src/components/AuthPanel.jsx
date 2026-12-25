import { useState } from 'react';
import { DEMO_MATCH_ID, loginUser, signupUser, simulateBall } from '../api.js';

export default function AuthPanel({ auth, onAuthChange, onLogout }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data =
        mode === 'signup'
          ? await signupUser({ email, password, name })
          : await loginUser({ email, password });
      onAuthChange(data);
      setOpen(false);
      setPassword('');
    } catch (err) {
      setError(err.message || 'Authentication failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulate() {
    setError('');
    setBusy(true);
    try {
      await simulateBall(DEMO_MATCH_ID, auth.token);
    } catch (err) {
      setError(err.message || 'Simulation failed');
    } finally {
      setBusy(false);
    }
  }

  if (auth?.user) {
    return (
      <section className="card auth-bar" aria-label="Account">
        <div className="auth-summary">
          <span>
            Signed in as <strong>{auth.user.name}</strong>{' '}
            <span className="pill">{auth.user.role}</span>
          </span>
          <div className="auth-actions">
            {auth.user.role === 'admin' && (
              <button type="button" className="btn btn-secondary" onClick={handleSimulate} disabled={busy}>
                Simulate ball
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={onLogout}>
              Log out
            </button>
          </div>
        </div>
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
      </section>
    );
  }

  return (
    <section className="card auth-bar" aria-label="Account">
      <div className="auth-summary">
        <span className="muted">Public scoreboard — sign in to interact</span>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            setOpen((v) => !v);
            setError('');
          }}
        >
          {open ? 'Close' : 'Log in / Sign up'}
        </button>
      </div>

      {open && (
        <form className="auth-form" onSubmit={handleSubmit}>
          <div className="auth-tabs">
            <button
              type="button"
              className={`tab-btn ${mode === 'login' ? 'active' : ''}`}
              onClick={() => {
                setMode('login');
                setError('');
              }}
            >
              Log in
            </button>
            <button
              type="button"
              className={`tab-btn ${mode === 'signup' ? 'active' : ''}`}
              onClick={() => {
                setMode('signup');
                setError('');
              }}
            >
              Sign up
            </button>
          </div>

          {mode === 'signup' && (
            <label className="field">
              <span>Name</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                autoComplete="name"
              />
            </label>
          )}

          <label className="field">
            <span>Email</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
            />
          </label>

          <label className="field">
            <span>Password</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={mode === 'signup' ? 6 : 1}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            />
          </label>

          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}

          <button type="submit" className="btn" disabled={busy}>
            {busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Log in'}
          </button>
        </form>
      )}
    </section>
  );
}
