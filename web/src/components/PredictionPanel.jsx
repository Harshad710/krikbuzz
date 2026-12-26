import { useState } from 'react';
import { DEMO_MATCH_ID, submitPrediction } from '../api.js';

const BUCKETS = ['0-5', '6-10', '11+'];

function expectedCycle(match) {
  const nextOver = match.nextOver;
  if (nextOver?.innings === 1 && nextOver?.over === 1 && match.innings === 2) {
    return match.cycle + 1;
  }
  return match.cycle;
}

export default function PredictionPanel({ match, auth, myPredictions, onSubmitted }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const nextOver = match.nextOver;
  const targetCycle = expectedCycle(match);
  const currentPick = myPredictions.find(
    (p) =>
      p.cycle === targetCycle &&
      p.innings === nextOver?.innings &&
      p.over === nextOver?.over
  );
  const activeOverNum = Math.floor((match.state?.legalBalls ?? 0) / 6) + 1;
  const activeLocked = Boolean(match.state?.overStarted);
  const recent = myPredictions.slice(0, 3);

  async function handlePick(bucket) {
    if (!auth?.token || !nextOver) return;
    setError('');
    setBusy(true);
    try {
      await submitPrediction(
        DEMO_MATCH_ID,
        { innings: nextOver.innings, over: nextOver.over, bucket },
        auth.token
      );
      await onSubmitted();
    } catch (err) {
      setError(err.message || 'Could not save prediction');
      await onSubmitted();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card pred-panel" aria-label="Over predictions">
      <div className="pred-header">
        <h2 className="section-title">Predict Next Over</h2>
        {nextOver && (
          <span className="pill">
            Inn {nextOver.innings} · Over {nextOver.over}
          </span>
        )}
      </div>

      {activeLocked && (
        <p className="pred-note">
          Inn {match.innings} · Over {activeOverNum} is in progress (locked).
        </p>
      )}

      {!auth?.user ? (
        <p className="pred-note">Log in to predict runs in the next over.</p>
      ) : currentPick ? (
        <p className="pred-picked">
          Your pick for Inn {currentPick.innings} Over {currentPick.over}:{' '}
          <strong>{currentPick.bucket}</strong>{' '}
          <span className="muted">
            {currentPick.points === null ? '(locked in)' : `(+${currentPick.points} pts)`}
          </span>
        </p>
      ) : (
        <div className="bucket-row">
          {BUCKETS.map((bucket) => (
            <button
              key={bucket}
              type="button"
              className="btn btn-secondary bucket-btn"
              disabled={busy}
              onClick={() => handlePick(bucket)}
            >
              {bucket} runs
            </button>
          ))}
        </div>
      )}

      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}

      {recent.length > 0 && (
        <ul className="pred-history">
          {recent.map((p) => (
            <li key={`${p.cycle}-${p.innings}-${p.over}`}>
              <span>
                C{p.cycle} I{p.innings} O{p.over}: <strong>{p.bucket}</strong>
              </span>
              <span className="muted">
                {p.points === null ? 'Pending' : `${p.points} pts`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
