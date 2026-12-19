// The shared display: the quiz master. The whole room looks at it, so it is read from across the
// room, and the scores and the state of every phone are always on it. With the key it also runs
// the game, with a few small controls that stay out of the way.
import { useCallback, useEffect, useRef, useState } from 'react';
import { renderSVG } from 'uqr';
import type { Moment } from '../../game/moments.ts';
import { JOKERS, type Joker } from '../../game/types.ts';
import type {
  Clock,
  LiveTeam,
  OpenQuestion,
  RoomStage,
  ScreenView,
  ShownAnswer,
  ShownPlay,
  Where,
} from '../../game/views.ts';
import { categoryName, JOKER_WORDS, score, signed } from '../../game/words.ts';
import { useAwake, useConnection, useGame, useTimeLeft } from './game.tsx';
import { Home } from './Home.tsx';
import { useMoments } from './moments.ts';
import {
  Countdown,
  JokerIcon,
  Message,
  OfflineNote,
  QuestionText,
  roundTitle,
  RoundRule,
  Shape,
  TeamName,
} from './parts.tsx';

type Stage<N extends RoomStage['name']> = Extract<RoomStage, { name: N }>;

export function Screen() {
  const { view, games } = useGame();
  useAwake();
  if (games) return <Home at="screen" />;
  if (view?.role === 'screen') return <Display view={view} />;
  return (
    <main className="screen">
      <Message title="Finding the quiz…" />
    </main>
  );
}

function Display({ view }: { view: ScreenView }) {
  const { stage, teams, clock, runs } = view;
  const [news, setNews] = useState<{ text: string; id: number } | null>(null);
  const [asking, setAsking] = useState<LiveTeam | null>(null);

  // Every moment of the game comes through here. This is where sounds and transitions start.
  const hear = useCallback((moment: Moment) => {
    const text = newsOf(moment);
    if (text) setNews((last) => ({ text, id: (last?.id ?? 0) + 1 }));
  }, []);
  useMoments(view, hear);

  const onRemove = runs ? setAsking : null;
  const paused = clock !== null && clock.stoppedAt !== null;
  const ownList = stage.name === 'lobby' || stage.name === 'scores' || stage.name === 'final';
  return (
    <main className={`screen on-${stage.name} ${ownList ? 'wide' : ''}`}>
      <OfflineNote />
      <section className="stage">
        {paused ? (
          <Message title="Paused">
            <p className="lead">Back in a moment.</p>
          </Message>
        ) : (
          <Now view={view} onRemove={onRemove} />
        )}
      </section>
      {!ownList && (
        <aside aria-label="Scores">
          <Scoreboard teams={teams} onRemove={onRemove} />
        </aside>
      )}
      <footer>
        {stage.name !== 'lobby' && (
          <p className="join-in">
            Join in at {addressOf(view)} with <b className="code">{view.code}</b>
          </p>
        )}
        {news && (
          <output key={news.id} className="news">
            {news.text}
          </output>
        )}
        {runs && <Controls key={view.step} view={view} paused={paused} />}
      </footer>
      {clock && !paused && !COUNTED.has(stage.name) && <Passing clock={clock} />}
      {asking && <Remove team={asking} onDone={() => setAsking(null)} />}
    </main>
  );
}

/** The stages with a countdown of their own. The others show quietly that they are moving on. */
const COUNTED = new Set<RoomStage['name']>(['joker', 'answer', 'speed']);

const addressOf = (view: ScreenView) =>
  view.joinUrl.replace(/^https?:\/\//, '').replace(/\/\w+$/, '');

function newsOf(moment: Moment): string | null {
  switch (moment.name) {
    case 'team-joined':
      return `${moment.team.emoji} ${moment.team.name} joined`;
    case 'team-dropped':
      return `📵 ${moment.team.name}’s phone has dropped`;
    case 'team-back':
      return `${moment.team.emoji} ${moment.team.name} is back`;
    default:
      return null;
  }
}

function Now({ view, onRemove }: { view: ScreenView; onRemove: OnRemove }) {
  const { stage, teams, clock } = view;
  switch (stage.name) {
    case 'lobby':
      return <Lobby view={view} onRemove={onRemove} />;
    case 'intro':
      return <RoundRule where={stage.where} />;
    case 'joker':
      return <PickJokers stage={stage} clock={clock} />;
    case 'answer':
      return (
        <>
          <Top where={stage.where} clock={clock} question={stage.question} />
          <QuestionText text={stage.question.text} />
          <Choices choices={stage.question.choices} />
          <Plays plays={stage.plays} />
        </>
      );
    case 'reveal':
      return <Reveal stage={stage} />;
    case 'scores':
      return (
        <>
          <h1>Scores after {roundTitle(stage.where).toLowerCase()}</h1>
          <Standings teams={teams} onRemove={onRemove} />
        </>
      );
    case 'speed':
      return <Race stage={stage} teams={teams} clock={clock} />;
    case 'speedResults':
      return <SpeedResults stage={stage} />;
    case 'final':
      return <Final teams={teams} onRemove={onRemove} />;
  }
}

/** Lists get denser as a room fills up, so that every team always fits. */
const density = (count: number) => (count > 30 ? 'packed' : count > 12 ? 'dense' : '');

// Teams and scores ----------------------------------------------------------------------------

type OnRemove = ((team: LiveTeam) => void) | null;

const STATUS = { played: '🃏', answered: '✓', blocked: '✋', finished: '🏁' };
const STATUS_WORDS = {
  played: 'has played a joker',
  answered: 'has answered',
  blocked: 'is blocked',
  finished: 'has finished',
};

function RemoveButton({ team, onRemove }: { team: LiveTeam; onRemove: OnRemove }) {
  if (!onRemove) return null;
  return (
    <button
      type="button"
      className="remove"
      aria-label={`Take out ${team.name}`}
      onClick={() => onRemove(team)}
    >
      ×
    </button>
  );
}

/** Always in view, always live: score, phone, and whether the team has acted. */
function Scoreboard({ teams, onRemove }: { teams: LiveTeam[]; onRemove: OnRemove }) {
  return (
    <ol className={`scoreboard ${density(teams.length)}`}>
      {teams.map((team) => (
        <li key={team.id} className={`${team.status ?? ''} ${team.here ? '' : 'away'}`}>
          <span className="place">{team.place}</span>
          <span className="who">
            <TeamName team={team} />
            {!team.here && <small>📵 Phone dropped</small>}
          </span>
          {team.status && (
            <span className="status" title={STATUS_WORDS[team.status]}>
              {STATUS[team.status]}
            </span>
          )}
          {team.gained !== null && team.gained !== 0 && (
            <span className={`gain ${team.gained < 0 ? 'minus' : ''}`}>{signed(team.gained)}</span>
          )}
          <b className={team.score < 0 ? 'minus' : ''}>{score(team.score)}</b>
          <RemoveButton team={team} onRemove={onRemove} />
        </li>
      ))}
    </ol>
  );
}

/** The same, as big as the screen allows, between rounds and at the end. */
function Standings({ teams, onRemove }: { teams: LiveTeam[]; onRemove: OnRemove }) {
  return (
    <ol className={`standings ${density(teams.length)}`}>
      {teams.map((team) => (
        <li key={team.id} className={`place${team.place} ${team.here ? '' : 'away'}`}>
          <span className="place">{team.place}</span>
          <TeamName team={team} />
          {!team.here && <small title="Phone dropped">📵</small>}
          {team.gained !== null && team.gained !== 0 && (
            <span className="gain">
              {signed(team.gained)}
              {teams.length <= 12 && ' this round'}
            </span>
          )}
          <b className={team.score < 0 ? 'minus' : ''}>{score(team.score)}</b>
          <RemoveButton team={team} onRemove={onRemove} />
        </li>
      ))}
    </ol>
  );
}

function Lobby({ view, onRemove }: { view: ScreenView; onRemove: OnRemove }) {
  const { teams, joinUrl, code, runs } = view;
  const people = teams.reduce((sum, team) => sum + team.people, 0);
  return (
    <>
      <div className="scan">
        <img
          className="qr"
          alt={`QR code for ${joinUrl}`}
          src={`data:image/svg+xml,${encodeURIComponent(renderSVG(joinUrl, { border: 2 }))}`}
        />
        <p>
          or go to <b>{addressOf(view)}</b>
          <br />
          and type <b className="code">{code}</b>
        </p>
      </div>
      <div className="arrivals">
        <h1>Scan to play</h1>
        <p className="lead">One phone for each team of 1 to 3 people.</p>
        {runs && <Start key={view.step} view={view} />}
        <p className="lead">
          {teams.length === 0
            ? 'Waiting for the first team…'
            : `${teams.length} ${teams.length === 1 ? 'team' : 'teams'}, ${people} ${people === 1 ? 'person' : 'people'}`}
        </p>
        <ul className={`chips ${density(teams.length)}`}>
          {teams.map((team) => (
            <li key={team.id} className={team.here ? '' : 'away'}>
              <TeamName team={team} />
              {!team.here && <small>📵 Phone dropped</small>}
              <RemoveButton team={team} onRemove={onRemove} />
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

// Running the game ----------------------------------------------------------------------------

/** Long enough that a double press on one screen isn't also a press on the next. */
const SETTLE_MS = 700;

function Start({ view }: { view: ScreenView }) {
  const connection = useConnection();
  return (
    <button
      type="button"
      className="main"
      disabled={view.teams.length === 0}
      onClick={() => connection.next(view.step)}
    >
      Start the quiz
    </button>
  );
}

/** Space starts or pauses, the right arrow moves on. A remote clicker sends the same keys. */
function Controls({ view, paused }: { view: ScreenView; paused: boolean }) {
  const connection = useConnection();
  const { step, stage, teams } = view;
  const inPlay = stage.name !== 'lobby' && stage.name !== 'final';
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);

  const next = useCallback(() => {
    if (settled) connection.next(step);
  }, [connection, settled, step]);

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const { target, key, repeat } = event;
      if (repeat || (target instanceof HTMLElement && target.closest('button, a, dialog'))) return;
      if (key === ' ') {
        event.preventDefault();
        if (stage.name === 'lobby') {
          if (teams.length > 0) connection.next(step);
          // A double press that starts the game shouldn't pause it too.
        } else if (inPlay && (settled || stage.name !== 'intro')) connection.pause(!paused);
      } else if (key === 'ArrowRight' && inPlay) next();
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  }, [connection, inPlay, next, paused, settled, stage.name, step, teams.length]);

  if (stage.name === 'lobby') return null;
  if (stage.name === 'final') {
    return (
      <nav className="controls">
        <a className="button" href="/screen">
          New game
        </a>
      </nav>
    );
  }
  return (
    <nav className="controls">
      <button
        type="button"
        title="Space"
        onClick={(event) => {
          connection.pause(!paused);
          // So that the space bar goes on meaning pause, not whatever was clicked last.
          event.currentTarget.blur();
        }}
      >
        {paused ? '▶ Carry on' : '⏸ Pause'}
      </button>
      <button
        type="button"
        title="Right arrow"
        disabled={!settled}
        onClick={(event) => {
          next();
          event.currentTarget.blur();
        }}
      >
        Next ▸
      </button>
    </nav>
  );
}

function Remove({ team, onDone }: { team: LiveTeam; onDone: () => void }) {
  const connection = useConnection();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog ref={dialog} onClose={onDone}>
      <h2>
        Take out <TeamName team={team} />?
      </h2>
      <p>Their points go too. Their phone can join again as a new team.</p>
      <div className="controls">
        <button type="button" onClick={onDone}>
          Keep them
        </button>
        <button
          type="button"
          className="danger"
          onClick={() => {
            connection.remove(team.id);
            onDone();
          }}
        >
          Take out
        </button>
      </div>
    </dialog>
  );
}

/** A thin line that fills up until the display moves on. */
function Passing({ clock }: { clock: Clock }) {
  const left = useTimeLeft(clock.deadline, clock.stoppedAt);
  return (
    <div
      className="passing"
      style={{ '--part': 1 - Math.min(1, left / (clock.seconds * 1000)) }}
      aria-hidden="true"
    />
  );
}

// A question ----------------------------------------------------------------------------------

const Top = ({
  where,
  clock,
  question,
}: {
  where: Where;
  clock: Clock | null;
  question?: OpenQuestion;
}) => (
  <div className="top">
    <p className="kicker">
      {roundTitle(where)} · Question {where.question} of {where.questions}
      {question && <> · {categoryName(question.category)}</>}
    </p>
    {clock && <Countdown clock={clock} />}
  </div>
);

function PickJokers({ stage, clock }: { stage: Stage<'joker'>; clock: Clock | null }) {
  return (
    <>
      <Top where={stage.where} clock={clock} />
      <h1>Play a joker?</h1>
      <ul className="joker-guide">
        {JOKERS.map((joker) => (
          <li key={joker}>
            <JokerIcon joker={joker} />
            <b>{JOKER_WORDS[joker].name}</b>
            <span>{JOKER_WORDS[joker].does}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

const DID: Record<Joker, string> = {
  fifty: 'plays 50/50',
  double: 'goes double',
  thief: 'steals from',
  block: 'blocks',
};

/** In a full room there can be dozens. Each team it happens to hears of it on its own phone. */
const MOST_PLAYS = 8;

function Plays({ plays }: { plays: ShownPlay[] }) {
  if (plays.length === 0) return null;
  const more = plays.length - MOST_PLAYS;
  return (
    <ul className={`plays ${plays.length > 4 ? 'dense' : ''}`}>
      {plays.slice(0, MOST_PLAYS).map(({ team, joker, target, stolen }) => (
        <li key={team.id}>
          <JokerIcon joker={joker} />
          <TeamName team={team} /> {DID[joker]} {target && <TeamName team={target} />}
          {stolen !== undefined && <b className={stolen < 0 ? 'minus' : ''}>{signed(stolen)}</b>}
        </li>
      ))}
      {more > 0 && <li>and {more} more</li>}
    </ul>
  );
}

function Choices({ choices, correct }: { choices: string[]; correct?: number }) {
  return (
    <ul className="answers">
      {choices.map((choice, i) => {
        const fate = correct === undefined ? '' : i === correct ? 'correct' : 'gone';
        return (
          <li key={choice} className={`answer c${i} ${fate}`}>
            <Shape choice={i} />
            <span>{choice}</span>
            {fate === 'correct' && <span className="tick">✓</span>}
          </li>
        );
      })}
    </ul>
  );
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(2)}s`;

function Reveal({ stage }: { stage: Stage<'reveal'> }) {
  const { answers, question, correct, fact, plays } = stage;
  return (
    <>
      <QuestionText text={question.text} />
      <Choices choices={question.choices} correct={correct} />
      {fact && <p className="fact">{fact}</p>}
      <InOrder answers={answers} />
      <Plays plays={plays} />
    </>
  );
}

/** Who answered, quickest first: the order the points hang on. */
function InOrder({ answers }: { answers: ShownAnswer[] }) {
  if (answers.length === 0) return <p className="lead">Nobody answered.</p>;
  return (
    <ol className={`in-order ${density(answers.length)}`}>
      {answers.map(({ team, choice, ms, right, earned }) => (
        <li key={team.id} className={right ? 'was-right' : ''}>
          <span className={`answer c${choice}`}>
            <Shape choice={choice} />
          </span>
          <TeamName team={team} />
          <span className="time">{seconds(ms)}</span>
          <b className={earned < 0 ? 'minus' : ''}>{signed(earned)}</b>
        </li>
      ))}
    </ol>
  );
}

// Speed rounds --------------------------------------------------------------------------------

function Race({
  stage,
  teams,
  clock,
}: {
  stage: Stage<'speed'>;
  teams: LiveTeam[];
  clock: Clock | null;
}) {
  const { where } = stage;
  // In an order that stays put, so a team can keep an eye on its lane.
  const lanes = teams.toSorted((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <div className="top">
        <div>
          <p className="kicker">{roundTitle(where)}</p>
          <h1>Go, go, go!</h1>
        </div>
        {clock && <Countdown clock={clock} />}
      </div>
      <ul className={`race ${density(lanes.length)}`}>
        {lanes.map((team) => (
          <li key={team.id} className={team.status === 'finished' ? 'done' : ''}>
            <span className="name">{team.name}</span>
            <span className="track">
              <span className="runner" style={{ '--part': team.done / where.questions }}>
                {team.emoji}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

function SpeedResults({ stage }: { stage: Stage<'speedResults'> }) {
  return (
    <>
      <h1>{stage.finished.length > 0 ? 'Jokers won' : 'Nobody finished in time'}</h1>
      <ol className={`standings wins ${density(stage.finished.length)}`}>
        {stage.finished.map((team, i) => (
          <li key={team.id} className={`place${i + 1}`}>
            <span className="place">{i + 1}</span>
            <TeamName team={team} />
            <span className="time">{seconds(team.ms)}</span>
            <span className="hand">
              {JOKERS.flatMap((joker) =>
                Array.from({ length: team.won[joker] }, (_, n) => (
                  <JokerIcon key={`${joker}${n}`} joker={joker} />
                )),
              )}
            </span>
          </li>
        ))}
      </ol>
    </>
  );
}

function Final({ teams, onRemove }: { teams: LiveTeam[]; onRemove: OnRemove }) {
  const winners = teams.filter((team) => team.place === 1);
  return (
    <>
      <p className="kicker">{winners.length > 1 ? 'The winners are' : 'The winner is'}</p>
      <h1 className={`winner ${density(winners.length * 4)}`}>
        {winners.map((team) => (
          <span key={team.id}>
            {team.emoji} {team.name}
          </span>
        ))}
      </h1>
      <p className="lead">🏆 with {score(winners[0]?.score ?? 0)} points</p>
      <Standings teams={teams.slice(winners.length)} onRemove={onRemove} />
    </>
  );
}
