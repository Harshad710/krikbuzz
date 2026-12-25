function getOutcome(ball) {
  if (ball.wicket) return { label: 'W', cls: 'badge wicket' };
  if (ball.extraType === 'wide') return { label: `${ball.extras}wd`, cls: 'badge extra' };
  if (ball.extraType === 'noball') {
    const label = ball.runsBat > 0 ? `${ball.runsBat}+nb` : 'nb';
    return { label, cls: 'badge extra' };
  }
  if (ball.extraType === 'bye') return { label: `${ball.extras}b`, cls: 'badge extra' };
  if (ball.extraType === 'legbye') return { label: `${ball.extras}lb`, cls: 'badge extra' };
  if (ball.runsBat === 6) return { label: '6', cls: 'badge six' };
  if (ball.runsBat === 4) return { label: '4', cls: 'badge four' };
  return { label: String(ball.runsBat), cls: 'badge run' };
}

export default function BallFeed({ balls }) {
  return (
    <section className="card feed" aria-label="Ball by ball feed">
      <h2 className="section-title">Ball-by-Ball</h2>
      {balls.length === 0 ? (
        <p className="empty-state">No deliveries yet. Waiting for the next ball…</p>
      ) : (
        <ol className="ball-list" reversed>
          {balls.map((ball) => {
            const outcome = getOutcome(ball);
            return (
              <li key={ball.seq} className="ball-item">
                <span className="ball-over">
                  {ball.over - 1}.{ball.ballInOver}
                </span>
                <span className={outcome.cls}>{outcome.label}</span>
                <div className="ball-details">
                  <p className="ball-matchup">
                    <span>{ball.bowler}</span> to <span>{ball.striker}</span>
                  </p>
                  {ball.commentary && <p className="ball-commentary">{ball.commentary}</p>}
                  <p className="ball-score-after">
                    {ball.scoreAfter?.runs}/{ball.scoreAfter?.wickets} ({ball.scoreAfter?.overs})
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
