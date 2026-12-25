export default function Scoreboard({ match }) {
  const battingTeam = match.teams?.[match.innings === 1 ? 0 : 1]?.name ?? 'Batting Team';
  const bowlingTeam = match.teams?.[match.innings === 1 ? 1 : 0]?.name ?? 'Bowling Team';
  const target = match.innings === 2 ? match.state?.target : null;
  const striker = match.state?.striker ?? '—';
  const bowler = match.state?.bowler ?? '—';

  return (
    <section className="card scoreboard" aria-label="Scoreboard">
      <div className="match-meta">
        <span className="teams">
          {battingTeam} <span className="muted">vs</span> {bowlingTeam}
        </span>
        <span className="pill">
          Cycle {match.cycle} · Inn {match.innings}
        </span>
      </div>

      <div className="score-row">
        <p className="score" aria-live="polite">
          {match.score.runs}/{match.score.wickets}
        </p>
        <div className="score-stats">
          <span>
            <strong>{match.overs}</strong> ov
          </span>
          <span>
            RR <strong>{Number(match.runRate).toFixed(2)}</strong>
          </span>
          {target !== null && target !== undefined && (
            <span>
              Target <strong>{target}</strong>
            </span>
          )}
        </div>
      </div>

      <dl className="players">
        <div>
          <dt>Striker</dt>
          <dd>{striker}</dd>
        </div>
        <div>
          <dt>Bowler</dt>
          <dd>{bowler}</dd>
        </div>
      </dl>
    </section>
  );
}
