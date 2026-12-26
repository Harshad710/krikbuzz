import { useState } from 'react';
import { DEMO_MATCH_ID, askMatchQuestion } from '../api.js';

export default function AskPanel({ auth }) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || !auth?.token) return;

    setError('');
    setBusy(true);
    try {
      const data = await askMatchQuestion(DEMO_MATCH_ID, trimmed, auth.token);
      setAnswer(data.answer);
    } catch (err) {
      setError(err.message || 'Could not answer question');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card chat-panel" aria-label="Ask the match">
      <h2 className="section-title">Ask the Match</h2>

      {!auth?.user ? (
        <p className="pred-note">Log in to ask factual questions about this match.</p>
      ) : (
        <form className="chat-form" onSubmit={handleSubmit}>
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={200}
            placeholder="e.g. Who is the top scorer?"
            aria-label="Ask a match question"
            disabled={busy}
          />
          <button type="submit" className="btn btn-secondary" disabled={busy || !question.trim()}>
            {busy ? '…' : 'Ask'}
          </button>
        </form>
      )}

      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}

      {answer && <p className="ask-answer">{answer}</p>}
    </section>
  );
}
