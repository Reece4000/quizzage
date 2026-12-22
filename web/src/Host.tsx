// An optional remote for a phone: what is happening on the shared display, and one button that moves
// the game on sooner than it would by itself.
import { useEffect, useState } from 'react';
import type { Clock, HostView, LiveTeam, RoomStage } from '../../game/views.ts';
import { ruleOf, score } from '../../game/words.ts';
import { useAwake, useConnection, useGame } from './game.tsx';
import { Home } from './Home.tsx';
import { Countdown, LETTERS, OfflineNote, roundTitle, TeamName } from './parts.tsx';

export function Host() {
  const { view } = useGame();
  useAwake();
  return view?.role === 'host' ? <Running view={view} /> : <Home at="host" />;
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
          Open the display
        </a>
      </header>
      <section className="now">
        <Now view={view} />
      </section>
      {problem && <p role="alert">{problem}</p>}
      <Next key={step} step={step} stage={stage} empty={teams.length === 0} />
      <section className="teams">
        <h2>{teamsAre(teams.length)}</h2>
        {away.length > 0 && (
          <p className="asleep">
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

function Now({ view }: { view: HostView }) {
  const { stage, joinUrl, teams, clock } = view;
  switch (stage.name) {
    case 'lobby':
      return (
        <>
          <h1>{teams.length === 0 ? 'Waiting for teams' : `${teamsAre(teams.length)} in`}</h1>
          <p>
            Open the display on the TV, so people can scan its QR code. Or tell them to go to{' '}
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
    case 'countdown':
      return <h1>3, 2, 1…</h1>;
    case 'joker':
      return (
        <>
          <Where stage={stage} clock={clock} />
          <h1>Teams are picking jokers</h1>
        </>
      );
    case 'cue':
      return (
        <>
          <Where stage={stage} clock={null} />
          <h1>
            {stage.where.plan.kind === 'music' ? 'The clip' : 'The picture'} is on its way to the big
            screen
          </h1>
        </>
      );
    case 'answer':
      return (
        <>
          <Where stage={stage} clock={clock} />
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
              {teams.filter((team) => team.status === 'answered').length} of {teams.length}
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
            {stage.answers.filter((answer) => answer.right).length} of {teamsAre(teams.length)}{' '}
            got it right
          </p>
        </>
      );
    case 'scores':
      return (
        <>
          <p className="kicker">Scores after {roundTitle(stage.where).toLowerCase()}</p>
          <Leaders teams={teams} />
        </>
      );
    case 'speed':
      return (
        <>
          <div className="strip">
            <p className="kicker">{roundTitle(stage.where)}</p>
            {clock && <Countdown clock={clock} />}
          </div>
          <h1>
            {teams.filter((team) => team.status === 'finished').length} of {teamsAre(teams.length)}{' '}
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
          <Leaders teams={teams} />
        </>
      );
  }
}

const Where = ({
  stage,
  clock,
}: {
  stage: Extract<RoomStage, { name: 'joker' | 'cue' | 'answer' }>;
  clock: Clock | null;
}) => (
  <div className="strip">
    <p className="kicker">
      {roundTitle(stage.where)} · Question {stage.where.question} of {stage.where.questions}
    </p>
    {clock && <Countdown clock={clock} />}
  </div>
);

const Leaders = ({ teams }: { teams: LiveTeam[] }) => (
  <ol className="podium">
    {teams.slice(0, 3).map((team) => (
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
    case 'countdown':
      return ['Go now', true];
    case 'joker':
    case 'cue':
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

function Next({ step, stage, empty }: { step: number; stage: RoomStage; empty: boolean }) {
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
  return (
    <button
      type="button"
      className={ticking ? 'quiet next' : 'main next'}
      disabled={!ready || !online || (stage.name === 'lobby' && empty)}
      onClick={() => connection.next(step)}
    >
      {label}
    </button>
  );
}
