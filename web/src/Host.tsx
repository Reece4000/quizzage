// The quiz master's page: what is happening, and one button that moves the game on.
import { type FormEvent, useEffect, useState } from 'react';
import type { HostView, RoomStage } from '../../game/views.ts';
import { ruleOf, score } from '../../game/words.ts';
import { useAwake, useConnection, useGame } from './game.tsx';
import { Countdown, LETTERS, Message, OfflineNote, roundTitle, TeamName } from './parts.tsx';

export function Host() {
  const { view, games, problem } = useGame();
  const connection = useConnection();
  useAwake();
  if (view?.role === 'host') return <Running view={view} />;
  return (
    <main className="host">
      <OfflineNote />
      {games ? (
        <div className="message">
          <h1>Quizzage</h1>
          <button type="button" className="main" onClick={() => connection.create()}>
            New game
          </button>
          {problem && <p role="alert">{problem}</p>}
          {games.length > 0 && (
            <>
              <h2>Or carry on with</h2>
              {games.map(({ code, teams, started }) => (
                <a className="button" key={code} href={`/host/${code}`}>
                  <b>{code}</b> {teams} {teams === 1 ? 'team' : 'teams'}
                  {started ? ', started' : ''}
                </a>
              ))}
            </>
          )}
        </div>
      ) : (
        <Message title="Finding the quiz…" />
      )}
    </main>
  );
}

export function AskForKey({ wrong, onKey }: { wrong: boolean; onKey: (key: string) => void }) {
  const [key, setKey] = useState('');
  const go = (event: FormEvent) => {
    event.preventDefault();
    if (key.trim()) onKey(key.trim());
  };
  return (
    <main className="host">
      <form className="join" onSubmit={go}>
        <h1>Quiz master</h1>
        <label>
          Your key
          <input
            value={key}
            onChange={(event) => setKey(event.target.value)}
            type="password"
            autoComplete="current-password"
          />
        </label>
        {wrong && <p role="alert">That isn’t the key. It’s where you started quizzage.</p>}
        <button type="submit" className="main" disabled={!key.trim()}>
          Go
        </button>
      </form>
    </main>
  );
}

const teamsAre = (count: number) => `${count} ${count === 1 ? 'team' : 'teams'}`;

function Running({ view }: { view: HostView }) {
  const { stage, code, teams, step } = view;
  const { problem } = useGame();
  const away = teams.filter((team) => !team.here);
  return (
    <main className="host">
      <OfflineNote />
      <header>
        <span>
          Game <b className="code">{code}</b>
        </span>
        <a href={`/screen/${code}`} target="_blank" rel="noreferrer">
          Open the big screen
        </a>
      </header>
      <section className="now">
        <Now stage={stage} joinUrl={view.joinUrl} />
      </section>
      {problem && <p role="alert">{problem}</p>}
      <Next key={step} step={step} stage={stage} />
      <section className="teams">
        <h2>{teamsAre(teams.length)}</h2>
        {away.length > 0 && (
          <p className="away">
            Phone asleep or away: {away.map((team) => team.name).join(', ')}. They can come back at
            any time.
          </p>
        )}
        <ul className="chips">
          {teams.map((team) => (
            <li key={team.id} className={team.here ? '' : 'out'}>
              <TeamName team={team} /> <small>{team.people}</small>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}

function Now({ stage, joinUrl }: { stage: RoomStage; joinUrl: string }) {
  switch (stage.name) {
    case 'lobby':
      return (
        <>
          <h1>{stage.teams.length === 0 ? 'Waiting for teams' : `${teamsAre(stage.teams.length)} in`}</h1>
          <p>
            Show the big screen, so people can scan its QR code. Or tell them to go to{' '}
            <b>{joinUrl}</b>
          </p>
        </>
      );
    case 'intro':
      return (
        <>
          <p className="kicker">{roundTitle(stage.where)}</p>
          <h1>{stage.where.plan.name}</h1>
          <p>{ruleOf(stage.where.plan, stage.where.questions)}</p>
        </>
      );
    case 'joker':
      return (
        <>
          <Where stage={stage} />
          <h1>Teams are picking jokers</h1>
        </>
      );
    case 'answer':
      return (
        <>
          <Where stage={stage} />
          <h1>{stage.question.text}</h1>
          <ul className="choices">
            {stage.question.choices.map((choice, i) => (
              <li key={choice}>
                <b>{LETTERS[i]}</b> {choice}
              </li>
            ))}
          </ul>
          <p>
            <b>
              {stage.teams.filter((team) => team.answered).length} of{' '}
              {stage.teams.filter((team) => !team.blocked).length}
            </b>{' '}
            have answered
          </p>
        </>
      );
    case 'reveal':
      return (
        <>
          <p className="kicker">
            {roundTitle(stage.where)} · Question {stage.where.question} of {stage.where.questions}
          </p>
          <h1>
            {LETTERS[stage.correct]}: {stage.question.choices[stage.correct]}
          </h1>
          {stage.fact && <p>{stage.fact}</p>}
          <p>
            {stage.answers.filter((answer) => answer.right).length} of {teamsAre(stage.standings.length)}{' '}
            got it right
          </p>
        </>
      );
    case 'scores':
      return (
        <>
          <p className="kicker">Scores after {roundTitle(stage.where).toLowerCase()}</p>
          <Leaders standings={stage.standings} />
        </>
      );
    case 'speed':
      return (
        <>
          <div className="strip">
            <p className="kicker">{roundTitle(stage.where)}</p>
            <Countdown deadline={stage.deadline} seconds={stage.seconds} />
          </div>
          <h1>
            {stage.teams.filter((team) => team.finished).length} of {teamsAre(stage.teams.length)}{' '}
            finished
          </h1>
        </>
      );
    case 'speedResults':
      return (
        <>
          <p className="kicker">{roundTitle(stage.where)}</p>
          <h1>{stage.finished[0] ? `${stage.finished[0].name} was quickest` : 'Nobody finished'}</h1>
        </>
      );
    case 'final':
      return (
        <>
          <p className="kicker">That’s the quiz</p>
          <Leaders standings={stage.standings} />
        </>
      );
  }
}

const Where = ({ stage }: { stage: Extract<RoomStage, { name: 'joker' | 'answer' }> }) => (
  <div className="strip">
    <p className="kicker">
      {roundTitle(stage.where)} · Question {stage.where.question} of {stage.where.questions}
    </p>
    <Countdown deadline={stage.deadline} seconds={stage.seconds} />
  </div>
);

const Leaders = ({ standings }: { standings: Extract<RoomStage, { name: 'final' }>['standings'] }) => (
  <ol className="podium">
    {standings.slice(0, 3).map((team) => (
      <li key={team.id}>
        {team.place}. <TeamName team={team} /> {score(team.score)}
      </li>
    ))}
  </ol>
);

/** What the button does, said on the button. The second is true when a clock is running. */
function nextUp(stage: RoomStage): [string, boolean] | null {
  switch (stage.name) {
    case 'lobby':
      return ['Start the quiz', false];
    case 'intro':
      return [stage.where.plan.kind === 'speed' ? 'Go!' : 'First question', false];
    case 'joker':
      return ['Show the question now', true];
    case 'answer':
      return ['Show the answer now', true];
    case 'reveal':
      if (stage.where.question < stage.where.questions) return ['Next question', false];
      return [stage.where.round < stage.where.rounds ? 'Show the scores' : 'Show the winner', false];
    case 'scores':
      return ['On to the next round', false];
    case 'speed':
      return ['Stop the speed round', true];
    case 'speedResults':
      return [stage.where.round < stage.where.rounds ? 'On to the next round' : 'Show the winner', false];
    case 'final':
      return null;
  }
}

/** Long enough that a double tap on one screen isn't also a tap on the next. */
const SETTLE_MS = 700;

function Next({ step, stage }: { step: number; stage: RoomStage }) {
  const connection = useConnection();
  const { online } = useGame();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);
  const next = nextUp(stage);
  if (!next) {
    return (
      <a className="button main" href="/host">
        New game
      </a>
    );
  }
  const [label, ticking] = next;
  const empty = stage.name === 'lobby' && stage.teams.length === 0;
  return (
    <button
      type="button"
      className={ticking ? 'quiet next' : 'main next'}
      disabled={!ready || !online || empty}
      onClick={() => connection.next(step)}
    >
      {label}
    </button>
  );
}
