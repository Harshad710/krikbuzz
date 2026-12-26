export default function Leaderboard({ entries }) {
  return (
    <section className="card" aria-label="Leaderboard">
      <h2 className="section-title">Leaderboard</h2>
      {entries.length === 0 ? (
        <p className="empty-state">No scored predictions yet.</p>
      ) : (
        <ol className="leaderboard-list">
          {entries.map((entry, idx) => (
            <li key={entry.userId} className="leaderboard-item">
              <span className="lb-rank">#{idx + 1}</span>
              <span className="lb-name">{entry.name}</span>
              <strong className="lb-points">{entry.points} pts</strong>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
