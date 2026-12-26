import { useState } from 'react';
import { DEMO_MATCH_ID, postChatMessage } from '../api.js';

export default function ChatPanel({ auth, messages, loading, error }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || !auth?.token) return;

    setSubmitError('');
    setBusy(true);
    try {
      await postChatMessage(DEMO_MATCH_ID, trimmed, auth.token);
      setText('');
    } catch (err) {
      setSubmitError(err.message || 'Could not send message');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card chat-panel" aria-label="Match chat">
      <h2 className="section-title">Fan Chat</h2>

      {loading ? (
        <p className="empty-state">Loading chat…</p>
      ) : error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : messages.length === 0 ? (
        <p className="empty-state">No messages yet. Say hello!</p>
      ) : (
        <ul className="chat-list">
          {messages.map((msg) => (
            <li key={msg.id} className="chat-item">
              <strong className="chat-author">{msg.name}:</strong>{' '}
              <span className="chat-text">{msg.text}</span>
            </li>
          ))}
        </ul>
      )}

      {!auth?.user ? (
        <p className="pred-note">Log in to join the chat.</p>
      ) : (
        <form className="chat-form" onSubmit={handleSubmit}>
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={300}
            placeholder="Write a message…"
            aria-label="Chat message"
            disabled={busy}
          />
          <button type="submit" className="btn btn-secondary" disabled={busy || !text.trim()}>
            Send
          </button>
        </form>
      )}

      {submitError && (
        <p className="auth-error" role="alert">
          {submitError}
        </p>
      )}
    </section>
  );
}
