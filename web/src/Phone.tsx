// A team's phone: one thing to do at a time.
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { MAX_NAME } from '../../game/protocol.ts';
import { JOKERS, type Joker, type JokerOutcome } from '../../game/types.ts';
import type { Clock, OpenQuestion, TeamStage, TeamView, Where } from '../../game/views.ts';
import { BIG_SCREEN, JOKER_WORDS, ordinal, score, signed } from '../../game/words.ts';
import { finalWait, REVEAL } from './beats.ts';
import type { Snapshot } from './connection.ts';
import { useAwake, useConnection, useGame, useTimeLeft } from './game.tsx';
import {
  BigScreen,
  Countdown,
  JokerIcon,
  LETTERS,
  mediaIn,
  Message,
  OfflineNote,
  QuestionText,
  RoundRule,
  SetName,
  Shape,
  TeamName,
} from './parts.tsx';

type Stage<N extends TeamStage['name']> = Extract<TeamStage, { name: N }>;

export function Phone() {
  const { view, who } = useGame();
  useAwake();
  // A long list of teams may have been scrolled. The next screen starts at the top.
  const screen = view?.role === 'team' ? view.stage.name : '';
  useEffect(() => {
    if (screen) scrollTo(0, 0);
  }, [screen]);
  if (who) return <Join {...who} />;
  if (view?.role !== 'team') {
    return (
      <main className="phone">
        <Message title="Finding the quiz…" />
      </main>
    );
  }
  return (
    <main className={`phone on-${view.stage.name}`}>
      <OfflineNote />
      <header>
        <TeamName team={view.team} />
        {view.stage.name !== 'lobby' && (
          <span className="points">
            <b>{score(view.team.score)}</b> points
          </span>
        )}
      </header>
      {view.clock && view.clock.stoppedAt !== null ? (
        <Message title="Paused">
          <p>The quiz goes on in a moment.</p>
        </Message>
      ) : (
        <Now view={view} />
      )}
    </main>
  );
}

function Now({ view }: { view: TeamView }) {
  const { stage, clock } = view;
  switch (stage.name) {
    case 'lobby':
      return (
        <Message title="You’re in!">
          <p className="big-emoji">{view.team.emoji}</p>
          <p>Find {view.team.name} on the big screen. The quiz starts soon.</p>
        </Message>
      );
    case 'intro':
      return (
        <div className="message">
          <RoundRule where={stage.where} />
          <Ready key={view.step} view={view}>
            We’re ready
          </Ready>
        </div>
      );
    case 'countdown':
      return clock && <CountIn clock={clock} />;
    case 'joker':
      return <PickJoker key={stage.q} stage={stage} view={view} />;
    case 'cue':
      return <Cue where={stage.where} />;
    case 'answer':
      return <AnswerQuestion key={stage.question.q} stage={stage} clock={clock} />;
    case 'reveal':
      return (
        <Reveal stage={stage}>
          <Ready key={view.step} view={view}>
            Next
          </Ready>
        </Reveal>
      );
    case 'scores':
      return (
        <Message title={`You’re ${ordinal(stage.place)}`}>
          <p>
            of {stage.teams} {stage.teams === 1 ? 'team' : 'teams'}, with {score(view.team.score)}{' '}
            points.
          </p>
          <p>All the scores are on the big screen.</p>
          <Ready key={view.step} view={view}>
            Next
          </Ready>
        </Message>
      );
    case 'speed':
      return <Speed stage={stage} clock={clock} />;
    case 'speedResults':
      return (
        <SpeedResults stage={stage}>
          <Ready key={view.step} view={view}>
            Next
          </Ready>
        </SpeedResults>
      );
    case 'final':
      return <Final stage={stage} view={view} />;
  }
}

/** Long enough that a double tap on one screen isn't also a tap on the next. */
const SETTLE_MS = 500;

/** For those who don't need the rest of this screen. When every team says so, the game moves on. */
function Ready({ view, children }: { view: TeamView; children: ReactNode }) {
  const connection = useConnection();
  const [settled, setSettled] = useState(false);
  const [tapped, setTapped] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!view.ready) return null;
  const { said, others } = view.ready;
  return said || tapped ? (
    <p className="hint ready">
      {others === 0 ? 'Here we go…' : `Waiting for ${others} more ${others === 1 ? 'team' : 'teams'}`}
    </p>
  ) : (
    <button
      type="button"
      className="quiet ready"
      disabled={!settled}
      onClick={() => {
        setTapped(true);
        connection.ready(view.step);
      }}
    >
      {children}
    </button>
  );
}

/** The question opens when the big screen has its picture or its clip: most often at once. */
function Cue({ where }: { where: Where }) {
  const kind = mediaIn(where) ?? 'picture';
  return (
    <>
      <div className="strip">
        <span>
          Question {where.question} of {where.questions}
        </span>
      </div>
      <Message title={BIG_SCREEN[kind].now}>
        <p className="big-emoji">{BIG_SCREEN[kind].icon}</p>
        <p>The question is on its way.</p>
      </Message>
    </>
  );
}

function CountIn({ clock }: { clock: Clock }) {
  const left = Math.max(1, Math.ceil(useTimeLeft(clock.deadline, clock.stoppedAt) / 1000));
  return (
    <div className="count-in">
      <p>Get ready to race</p>
      <b key={left}>{left}</b>
    </div>
  );
}

/** A small buzz in the hand, on phones that can. */
const buzz = (...pattern: number[]) => {
  if ('vibrate' in navigator) navigator.vibrate(pattern);
};

// Joining -------------------------------------------------------------------------------------

function Join({ maxTeamSize, room, set }: NonNullable<Snapshot['who']>) {
  const connection = useConnection();
  const { problem } = useGame();
  const [name, setName] = useState('');
  const [people, setPeople] = useState(1);
  const [sent, setSent] = useState(false);
  const joining = sent && !problem;

  const join = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setSent(true);
    connection.join(name, people);
  };
  return (
    <main className="phone">
      <OfflineNote />
      <form className="join" onSubmit={join}>
        <header>
          <p>Join the quiz</p>
          {room && <h1 className="room">{room}</h1>}
          {set && <SetName set={set} />}
        </header>
        <label>
          Your team’s name
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={MAX_NAME}
            autoComplete="off"
            autoCapitalize="words"
            enterKeyHint="go"
            required
          />
        </label>
        <fieldset>
          <legend>How many of you are on this phone?</legend>
          <div className="picks people">
            {Array.from({ length: maxTeamSize }, (_, i) => i + 1).map((count) => (
              <label key={count}>
                <input
                  type="radio"
                  name="people"
                  checked={people === count}
                  onChange={() => setPeople(count)}
                />
                <span>{count}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {problem && <p role="alert">{problem}</p>}
        <button type="submit" className="main" disabled={joining || !name.trim()}>
          {joining ? 'Joining…' : 'Join'}
        </button>
      </form>
    </main>
  );
}

// Jokers --------------------------------------------------------------------------------------

const REFUSED: Partial<Record<JokerOutcome, string>> = {
  taken: 'Another team got there first. Pick another.',
  'too-late': 'Time was up.',
  'no-target': 'Pick another team.',
};

function PickJoker({ stage, view }: { stage: Stage<'joker'>; view: TeamView }) {
  const connection = useConnection();
  const { joker: sent, jokerRefused } = useGame();
  const [choosing, setChoosing] = useState<'thief' | 'block' | null>(null);
  const { q, targets, where } = stage;

  const onWhom = (id: string | undefined) =>
    targets.thief.find((team) => team.id === id) ?? null;
  const played =
    stage.played ?? (sent?.q === q ? { joker: sent.joker, target: onWhom(sent.target) } : null);

  const head = (
    <div className="strip">
      <span>
        Question {where.question} of {where.questions}
      </span>
      {view.clock && <Countdown clock={view.clock} />}
    </div>
  );

  if (played) {
    return (
      <>
        {head}
        <Message title={JOKER_WORDS[played.joker].name}>
          <JokerIcon joker={played.joker} />
          <p>
            {played.target ? (
              <>
                {played.joker === 'thief' ? 'Stealing from' : 'Blocking'}{' '}
                <TeamName team={played.target} />
              </>
            ) : (
              'It’s played.'
            )}
          </p>
          <p>Nobody else knows until the answer is shown.</p>
        </Message>
      </>
    );
  }
  if (view.ready?.said && stage.canPlay) {
    return (
      <>
        {head}
        <Message title="No joker">
          <p>You’re keeping them for later.</p>
          <Ready view={view}>No joker</Ready>
        </Message>
      </>
    );
  }
  if (!stage.canPlay) {
    return (
      <>
        {head}
        <Message title="Get ready">
          <p>You have no joker to play. The question is next.</p>
        </Message>
      </>
    );
  }
  if (choosing) {
    return (
      <>
        {head}
        <h1>{choosing === 'thief' ? 'Steal from which team?' : 'Block which team?'}</h1>
        {jokerRefused?.q === q && <p role="alert">{REFUSED[jokerRefused.why]}</p>}
        <div className="targets">
          {targets[choosing].map((team) => (
            <button
              type="button"
              key={team.id}
              disabled={team.taken}
              onClick={() => connection.play({ q, joker: choosing, target: team.id })}
            >
              <TeamName team={team} />
              {team.taken && <small>Taken</small>}
            </button>
          ))}
        </div>
        <button type="button" className="quiet" onClick={() => setChoosing(null)}>
          Back
        </button>
      </>
    );
  }
  const free = (joker: Joker) => {
    if (view.team.jokers[joker] < 1) return false;
    return joker === 'fifty' || joker === 'double' || targets[joker].some((team) => !team.taken);
  };
  return (
    <>
      {head}
      <h1>Play a joker?</h1>
      <div className="jokers">
        {JOKERS.map((joker) => (
          <button
            type="button"
            key={joker}
            disabled={!free(joker)}
            onClick={() => {
              if (joker === 'thief' || joker === 'block') setChoosing(joker);
              else connection.play({ q, joker });
            }}
          >
            <JokerIcon joker={joker} />
            <b>{JOKER_WORDS[joker].name}</b>
            <span>{JOKER_WORDS[joker].does}</span>
            <small>
              {view.team.jokers[joker] > 0 ? `You have ${view.team.jokers[joker]}` : 'None left'}
            </small>
          </button>
        ))}
      </div>
      <Ready key={view.step} view={view}>
        No joker this time
      </Ready>
    </>
  );
}

// Answering -----------------------------------------------------------------------------------

function Answers({
  question,
  gone,
  chosen,
  disabled,
}: {
  question: OpenQuestion;
  gone: number[];
  chosen: number | null;
  disabled: boolean;
}) {
  const connection = useConnection();
  return (
    <div className="answers">
      {question.choices.map((choice, i) => (
        <button
          type="button"
          key={LETTERS[i]}
          className={`answer c${i} ${chosen === i ? 'chosen' : ''} ${gone.includes(i) ? 'gone' : ''}`}
          disabled={disabled || gone.includes(i) || chosen !== null}
          aria-pressed={chosen === i}
          onClick={() => {
            buzz(20);
            connection.answer(question.q, i);
          }}
        >
          <Shape choice={i} />
          <span>{choice}</span>
        </button>
      ))}
    </div>
  );
}

function AnswerQuestion({ stage, clock }: { stage: Stage<'answer'>; clock: Clock | null }) {
  const { tap } = useGame();
  const { question, where, removed, blockedBy, locked } = stage;
  const over = useTimeLeft(clock?.deadline ?? 0) === 0;
  const chosen = locked ?? (tap?.q === question.q ? tap.choice : null);
  const confirmed = locked !== null || tap?.seq !== undefined;
  return (
    <>
      <div className="strip">
        <span>
          Question {where.question} of {where.questions}
        </span>
        {clock && <Countdown clock={clock} />}
      </div>
      <QuestionText text={question.text} />
      <BigScreen where={where} />
      {blockedBy ? (
        <Message title="Blocked!">
          <JokerIcon joker="block" />
          <p>
            <TeamName team={blockedBy} /> stopped you answering this one.
          </p>
        </Message>
      ) : (
        <>
          <Answers question={question} gone={removed} chosen={chosen} disabled={over} />
          <output className="confirm" data-confirmed={chosen !== null && confirmed}>
            {chosen === null ? (over ? 'Time’s up' : '') : confirmed ? '✓ Locked in' : 'Sending…'}
          </output>
        </>
      )}
    </>
  );
}

function Reveal({ stage, children }: { stage: Stage<'reveal'>; children: ReactNode }) {
  const { question, correct, choice, result, place } = stage;
  const { right, gained, stolen, stolenFrom, stolenBy, blockedBy, doubled } = result;
  // In step with the display, so that no phone gives the answer away.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (right) buzz(40, 60, 90);
      else if (right === false) buzz(250);
    }, REVEAL.right * 1000);
    return () => clearTimeout(timer);
  }, [right]);
  const title = blockedBy
    ? 'You were blocked'
    : right === null
      ? 'No answer'
      : right
        ? 'Right!'
        : 'Not this time';
  return (
    <div
      className={`result ${right ? 'right' : right === false ? 'wrong' : ''}`}
      style={{ '--at': `${REVEAL.right}s` }}
    >
      {right && <Sparks />}
      <h1>{title}</h1>
      <p className={`gained ${gained < 0 ? 'minus' : ''}`}>{signed(gained)}</p>
      <ul className="why">
        {right && result.place !== null && <li>{ordinal(result.place)} right answer</li>}
        {doubled && right !== null && <li>Your double counted</li>}
        {blockedBy && (
          <li>
            by <TeamName team={blockedBy} />
          </li>
        )}
        {stolenBy && (
          <li>
            <TeamName team={stolenBy} /> took your {signed(result.earned)}
          </li>
        )}
        {stolenFrom && (
          <li>
            You took {signed(stolen)} from <TeamName team={stolenFrom} />
          </li>
        )}
      </ul>
      <div className="right-answer">
        <small>{choice === correct ? 'Your answer' : 'The answer was'}</small>
        <div className={`answer c${correct}`}>
          <Shape choice={correct} />
          <span>{question.choices[correct]}</span>
        </div>
      </div>
      <p>You’re {ordinal(place)}.</p>
      {children}
    </div>
  );
}

/** Paper thrown in the air, made of nothing but styles: phones have enough to load. */
const Sparks = () => (
  <div className="sparks" aria-hidden="true">
    {Array.from({ length: 18 }, (_, i) => (
      <i key={i} style={{ '--i': i }} />
    ))}
  </div>
);

// Speed rounds --------------------------------------------------------------------------------

function Speed({ stage, clock }: { stage: Stage<'speed'>; clock: Clock | null }) {
  const { tap } = useGame();
  const { question, waitUntil, waitSeconds, where, finished } = stage;
  const waiting = useTimeLeft(waitUntil);
  if (!question) {
    return (
      <Message title="Finished!">
        <p className="big-emoji">🏁</p>
        <p>You came {ordinal(finished ?? 0)}. Watch the others on the big screen.</p>
      </Message>
    );
  }
  const chosen = tap?.q === question.q ? tap.choice : null;
  return (
    <>
      <div className="strip">
        <span className="steps" aria-label={`${where.question - 1} of ${where.questions} right`}>
          {Array.from({ length: where.questions }, (_, i) => (
            <i key={i} className={i + 1 < where.question ? 'done' : ''} />
          ))}
        </span>
        {clock && <Countdown clock={clock} />}
      </div>
      <QuestionText text={question.text} />
      <Answers
        key={question.q}
        question={question}
        gone={[]}
        chosen={chosen}
        disabled={waiting > 0}
      />
      <output className="confirm">
        {waiting > 0 && (
          <span className="wait" style={{ '--part': waiting / (waitSeconds * 1000) }}>
            Not that one! Try this.
          </span>
        )}
      </output>
    </>
  );
}

function SpeedResults({ stage, children }: { stage: Stage<'speedResults'>; children: ReactNode }) {
  const { finished, won } = stage;
  const count = won ? JOKERS.reduce((sum, joker) => sum + won[joker], 0) : 0;
  return (
    <Message title={finished === null ? 'Time’s up' : `You came ${ordinal(finished)}`}>
      {won && count > 0 ? (
        <>
          <p>
            You win {count} {count === 1 ? 'joker' : 'jokers'}:
          </p>
          <ul className="won">
            {JOKERS.filter((joker) => won[joker] > 0).map((joker) => (
              <li key={joker}>
                <JokerIcon joker={joker} />
                {won[joker] > 1 ? `${won[joker]} × ` : ''}
                {JOKER_WORDS[joker].name}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>No new jokers this time. You keep the ones you have.</p>
      )}
      {children}
    </Message>
  );
}

function Final({ stage, view }: { stage: Stage<'final'>; view: TeamView }) {
  const won = stage.place === 1;
  const [told, setTold] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setTold(true), finalWait(stage.teams) * 1000);
    return () => clearTimeout(timer);
  }, [stage.teams]);
  if (!told) {
    return (
      <Message title="And the winner is…">
        <p className="big-emoji">🥁</p>
        <p>Look at the big screen!</p>
      </Message>
    );
  }
  return (
    <Message
      title={won ? (stage.shared ? 'You won, together!' : 'You won!') : `You came ${ordinal(stage.place)}`}
    >
      <p className="big-emoji">{won ? '🏆' : view.team.emoji}</p>
      <p>
        {score(view.team.score)} points. {won ? 'Well played!' : 'Thanks for playing!'}
      </p>
    </Message>
  );
}
