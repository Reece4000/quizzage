// The shared display: the quiz master. The whole room looks at it, so it is read from across the
// room, and the scores and the state of every phone are always on it. With the key it also runs
// the game, with a few small controls that stay out of the way.
import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { renderSVG } from 'uqr';
import type { Moment } from '../../game/moments.ts';
import { JOKERS, type Joker } from '../../game/types.ts';
import type {
  Clock,
  LiveTeam,
  RoomStage,
  ScreenView,
  ShownAnswer,
  ShownMedia,
  ShownPlay,
  Where,
} from '../../game/views.ts';
import { categoryName, JOKER_WORDS, score, signed } from '../../game/words.ts';
import { podiumTimes, REVEAL } from './beats.ts';
import { useAwake, useConnection, useGame, useTimeLeft } from './game.tsx';
import { Home } from './Home.tsx';
import { type Loaded, useMedia } from './media.ts';
import { useMoments } from './moments.ts';
import { Climbing, Later, Sky, type SkyHandle, useCurtain, useGlide } from './motion.tsx';
import {
  Countdown,
  JokerIcon,
  mediaIn,
  Message,
  OfflineNote,
  roundTitle,
  RoundRule,
  SetName,
  Shape,
  TeamName,
} from './parts.tsx';
import { Sound } from './sound/index.ts';
import './show.css';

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

/** What stays up, with parts of it changing, has one name. A new name is a new scene. */
function sceneOf(stage: RoomStage): string {
  // A question with a picture is there from the moment the picture is on its way.
  if (stage.name === 'cue') return `question ${stage.where.round - 1}.${stage.where.question - 1}`;
  if ('question' in stage) return `question ${stage.question.q}`;
  return 'where' in stage ? `${stage.name} ${stage.where.round}.${stage.where.question}` : stage.name;
}

function Display({ view }: { view: ScreenView }) {
  const { clock, runs, step } = view;
  // A second screen in the same room starts quiet, so that there is only one band.
  const [sound] = useState(() => new Sound(!runs));
  useEffect(() => sound.start(), [sound]);
  const { shown, curtain } = useCurtain(view);
  const { stage, teams } = shown;
  const sky = useRef<SkyHandle>(null);
  const [news, setNews] = useState<{ text: string; id: number } | null>(null);
  const [splash, setSplash] = useState<{ text: string; step: number } | null>(null);
  const [late, setLate] = useState<{ left: number; step: number } | null>(null);
  const [asking, setAsking] = useState<LiveTeam | null>(null);
  const paused = clock !== null && clock.stoppedAt !== null;

  // Every moment of the game comes through here: the sounds, and whatever moves because of it.
  const hear = useCallback(
    (moment: Moment) => {
      sound.hear(moment);
      const text = newsOf(moment);
      if (text) setNews((last) => ({ text, id: (last?.id ?? 0) + 1 }));
      switch (moment.name) {
        case 'round-opened':
        case 'round-won':
        case 'game-won':
          sky.current?.gust();
          break;
        case 'team-joined':
          requestAnimationFrame(() => sky.current?.burst('.chips li:last-child', 24));
          break;
        case 'last-seconds':
          setLate({ left: moment.left, step });
          break;
        case 'race-started':
          setSplash({ text: 'GO!', step });
          break;
        case 'team-finished':
          sky.current?.burst(`.race [data-id="${moment.team.id}"] .runner`, 40);
          break;
        case 'reveal':
          if (moment.right > 0) {
            setTimeout(() => sky.current?.burst('.answers .correct', 70), REVEAL.right * 1000);
          }
          break;
        case 'podium':
          if (moment.place === 1) {
            sky.current?.burst('.podium .place1', 160);
            sky.current?.rain(9);
          }
          break;
        default:
      }
    },
    [sound, step],
  );
  useMoments(view, hear);
  const { loaded, clip } = useQuestionMedia(view, shown.stage, sound, paused);
  useEffect(
    () => sound.scene(view.stage.name, paused, clip),
    [sound, view.stage.name, paused, clip],
  );

  const onRemove = runs ? setAsking : null;
  const ownList = stage.name === 'lobby' || stage.name === 'scores' || stage.name === 'final';
  return (
    <main className={`screen on-${stage.name} ${ownList ? 'wide' : ''}`}>
      <Sky ref={sky} />
      <div className="lights" aria-hidden="true">
        {Array.from({ length: 28 }, (_, i) => (
          <i key={i} />
        ))}
      </div>
      <OfflineNote />
      <section className="stage" key={paused ? 'paused' : sceneOf(stage)}>
        {paused ? (
          <Message title="Paused">
            <p className="lead">Back in a moment.</p>
          </Message>
        ) : (
          <Now view={shown} loaded={loaded} onRemove={onRemove} hear={hear} />
        )}
      </section>
      {!ownList && (
        <aside aria-label="Scores">
          <Scoreboard
            teams={teams}
            onRemove={onRemove}
            wait={stage.name === 'reveal' ? REVEAL.scores : 0}
          />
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
        <div className="controls">
          <SoundButton sound={sound} />
          {runs && <Controls key={view.step} view={view} paused={paused} />}
        </div>
      </footer>
      <CantHear sound={sound} view={view} />
      {clock && !paused && !COUNTED.has(stage.name) && <Passing clock={clock} />}
      {late?.step === step && !paused && <div key={late.left} className="heartbeat" aria-hidden="true" />}
      {splash?.step === step && <div className="splash">{splash.text}</div>}
      {curtain !== null && <Curtain key={curtain} />}
      {asking && <Remove team={asking} onDone={() => setAsking(null)} />}
    </main>
  );
}

const NOTHING_TO_SHOW = { media: null };

/**
 * Loads what the question shows or plays, tells the server when the room can see or hear it, and
 * plays the clip for as long as the question is open.
 */
function useQuestionMedia(view: ScreenView, shown: RoomStage, sound: Sound, paused: boolean) {
  const connection = useConnection();
  const { online } = useGame();
  const hearing = useSyncExternalStore(sound.subscribe, sound.state);
  const { media } = 'media' in shown ? shown : NOTHING_TO_SHOW;
  const loaded = useMedia(media);
  const { stage, step, clock } = view;

  // A clip that nobody can hear yet isn't ready, unless the sound was turned off on purpose.
  const heard = loaded?.clip === undefined || hearing !== 'waiting';
  const ready = stage.name === 'cue' && loaded !== null && heard && !paused;
  useEffect(() => {
    if (ready && online) connection.shown(step);
  }, [connection, online, ready, step]);

  const buffer = stage.name === 'answer' && !paused ? loaded?.clip : undefined;
  // The clock moves along when the game was paused, or the server was away, and the clip with it.
  const opened = clock ? clock.deadline - clock.seconds * 1000 : 0;
  useEffect(() => {
    sound.clip(buffer ?? null, connection.now() - opened);
  }, [buffer, connection, opened, sound]);

  return { loaded, clip: media?.kind === 'music' };
}

/** Said from the start of a music round, while there is still time to do something about it. */
function CantHear({ sound, view }: { sound: Sound; view: ScreenView }) {
  const state = useSyncExternalStore(sound.subscribe, sound.state);
  const { stage, runs } = view;
  const listening =
    (stage.name === 'intro' || stage.name === 'joker' || stage.name === 'cue' || stage.name === 'answer') &&
    mediaIn(stage.where) === 'music';
  // A second screen in the room is quiet on purpose.
  if (!listening || state === 'on' || (state === 'off' && !runs)) return null;
  return (
    <p role="alert" className="cant-hear">
      {state === 'waiting'
        ? '🔇 Click anywhere to turn the sound on. This round needs it.'
        : '🔇 The sound is off, and this round needs it. Press M to turn it on.'}
    </p>
  );
}

const Curtain = () => (
  <div className="curtain" aria-hidden="true">
    <i />
    <i />
    <i />
  </div>
);

const SOUND_WORDS = { on: '🔊 Sound', off: '🔇 Sound off', waiting: '🔇 Click for sound' };

function SoundButton({ sound }: { sound: Sound }) {
  const state = useSyncExternalStore(sound.subscribe, sound.state);
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'm' && !event.repeat) sound.toggle();
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  }, [sound]);
  return (
    <button
      type="button"
      className={`sound ${state}`}
      title="M"
      aria-pressed={state !== 'off'}
      onClick={(event) => {
        // The click itself is what lets it play, when the browser was waiting for one.
        if (state !== 'waiting') sound.toggle();
        event.currentTarget.blur();
      }}
    >
      {SOUND_WORDS[state]}
    </button>
  );
}

/** The stages with a countdown of their own. The others show quietly that they are moving on. */
const COUNTED = new Set<RoomStage['name']>(['countdown', 'joker', 'cue', 'answer', 'speed']);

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

type Hear = (moment: Moment) => void;

function Now({
  view,
  loaded,
  onRemove,
  hear,
}: {
  view: ScreenView;
  loaded: Loaded | null;
  onRemove: OnRemove;
  hear: Hear;
}) {
  const { stage, teams, clock } = view;
  switch (stage.name) {
    case 'lobby':
      return <Lobby view={view} onRemove={onRemove} />;
    case 'intro':
      return <RoundRule where={stage.where} />;
    case 'countdown':
      return clock && <CountIn clock={clock} />;
    case 'joker':
      return <PickJokers stage={stage} clock={clock} />;
    case 'cue':
      return <Cue where={stage.where} />;
    case 'answer':
    case 'reveal':
      return (
        <Asked stage={stage} loaded={loaded} clock={stage.name === 'answer' ? clock : null} />
      );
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
      return <Final teams={teams} onRemove={onRemove} hear={hear} />;
  }
}

/** Lists get denser as a room fills up, so that every team always fits. */
const density = (count: number) => (count > 30 ? 'packed' : count > 12 ? 'dense' : '');

// Teams and scores ----------------------------------------------------------------------------

type OnRemove = ((team: LiveTeam) => void) | null;

const STATUS = { ready: '👍', answered: '✓', finished: '🏁' };
const STATUS_WORDS = { ready: 'is ready', answered: 'has answered', finished: 'has finished' };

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
function Scoreboard({
  teams,
  onRemove,
  wait,
}: {
  teams: LiveTeam[];
  onRemove: OnRemove;
  /** After a question the points go on once everything else has been seen. */
  wait: number;
}) {
  const list = useGlide<HTMLOListElement>(wait);
  return (
    <ol ref={list} className={`scoreboard ${density(teams.length)}`} style={{ '--wait': `${wait}s` }}>
      {teams.map((team) => (
        <li
          key={team.id}
          data-id={team.id}
          className={`${team.status ?? ''} ${team.here ? '' : 'away'}`}
        >
          <span className="place">
            <Later value={team.place} wait={wait} />
          </span>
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
          <b className={team.score < 0 ? 'minus' : ''}>
            <Climbing value={team.score} wait={wait} />
          </b>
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
      {teams.map((team, i) => (
        <li
          key={team.id}
          className={`place${team.place} ${team.here ? '' : 'away'}`}
          style={{ '--i': teams.length - i, '--n': teams.length }}
        >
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
          or go to{' '}
          <b className="address">
            {/* A long one goes on two lines, and never breaks in the middle of a word. */}
            {[...addressOf(view).matchAll(/[^.]+\.?/g)].map(({ 0: part, index }) => (
              <Fragment key={index}>
                <wbr />
                <span>{part}</span>
              </Fragment>
            ))}
          </b>
          <br />
          and type <b className="code">{code}</b>
        </p>
      </div>
      <div className="arrivals">
        {view.name && <p className="room">{view.name}</p>}
        {view.set && <SetName set={view.set} />}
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
      <a className="button" href="/screen">
        New game
      </a>
    );
  }
  return (
    <>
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
    </>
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

const Top = ({ where, clock, category }: { where: Where; clock: Clock | null; category?: string }) => (
  <div className="top">
    <p className="kicker">
      {roundTitle(where)} · Question {where.question} of {where.questions}
      {category && <> · {categoryName(category)}</>}
    </p>
    {clock && <Countdown clock={clock} />}
  </div>
);

/** 3, 2, 1, as big as it goes. */
function CountIn({ clock }: { clock: Clock }) {
  const left = Math.max(1, Math.ceil(useTimeLeft(clock.deadline, clock.stoppedAt) / 1000));
  return (
    <div className="count-in">
      <p className="kicker">Get ready to race</p>
      <b key={left}>{left}</b>
    </div>
  );
}

function PickJokers({ stage, clock }: { stage: Stage<'joker'>; clock: Clock | null }) {
  return (
    <>
      <Top where={stage.where} clock={clock} />
      <h1>Play a joker? Keep it secret!</h1>
      <ul className="joker-guide">
        {JOKERS.map((joker, i) => (
          <li key={joker} style={{ '--i': i }}>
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
  fifty: 'played 50/50',
  double: 'went double',
  thief: 'stole from',
  block: 'blocked',
};

/** Secret until now. In a full room there can be dozens, and each team hears of its own. */
const MOST_PLAYS = 8;

function Plays({ plays }: { plays: ShownPlay[] }) {
  if (plays.length === 0) return null;
  const more = plays.length - MOST_PLAYS;
  return (
    <ul className={`plays ${plays.length > 4 ? 'dense' : ''}`}>
      {plays.slice(0, MOST_PLAYS).map(({ team, joker, target, stolen }, i) => (
        <li key={team.id} style={{ '--at': `${REVEAL.jokers + i * REVEAL.eachJoker}s` }}>
          <JokerIcon joker={joker} />
          <TeamName team={team} /> {DID[joker]} {target && <TeamName team={target} />}
          {stolen !== undefined && <b className={stolen < 0 ? 'minus' : ''}>{signed(stolen)}</b>}
        </li>
      ))}
      {more > 0 && <li>and {more} more</li>}
    </ul>
  );
}

/** Words that land one after another. Their places never change, so a place names a word. */
const Words = ({ text }: { text: string }) => {
  const words = text.split(' ').map((word, i) => ({ word, i, id: `${i} ${word}` }));
  return (
    <h1 className={`question ${text.length > 70 ? 'long' : ''}`}>
      {words.map(({ word, i, id }) => (
        <span key={id}>
          <span className="word" style={{ '--i': i }}>
            {word}
          </span>{' '}
        </span>
      ))}
    </h1>
  );
};

const ON_ITS_WAY = { picture: 'The picture is on its way…', music: 'The clip is on its way…' };
const NO_LUCK = {
  picture: 'The picture won’t load. Have a guess!',
  music: 'The clip won’t play. Have a guess!',
};

/** Mostly gone before anyone could read it, so it says nothing until it has been there a moment. */
const Cue = ({ where }: { where: Where }) => (
  <>
    <Top where={where} clock={null} />
    <p className="on-its-way">{ON_ITS_WAY[mediaIn(where) ?? 'picture']}</p>
  </>
);

/** What the question shows, or something to look at while it plays. */
function Media({ media, loaded, over }: { media: ShownMedia; loaded: Loaded | null; over: boolean }) {
  const { kind } = media;
  const here = loaded?.picture !== undefined || loaded?.clip !== undefined;
  if (kind === 'music' && over) return null;
  return (
    <div className={here ? kind : `${kind} missing`}>
      {!here && <p className="lead">{loaded?.failed ? NO_LUCK[kind] : ON_ITS_WAY[kind]}</p>}
      {loaded?.picture && <img src={loaded.picture} alt="What the question is about" />}
      {loaded?.clip && BARS.map((i) => <i key={i} style={{ '--i': i }} />)}
    </div>
  );
}

const BARS = Array.from({ length: 21 }, (_, i) => i);

/** The same from the question to its answer, so that what is on the screen stays and changes. */
function Asked({
  stage,
  loaded,
  clock,
}: {
  stage: Stage<'answer'> | Stage<'reveal'>;
  loaded: Loaded | null;
  clock: Clock | null;
}) {
  const { question, where, media } = stage;
  const correct = stage.name === 'reveal' ? stage.correct : null;
  return (
    <>
      <Top where={where} clock={clock} category={question.category} />
      <Words text={question.text} />
      {media && <Media media={media} loaded={loaded} over={stage.name === 'reveal'} />}
      <ul className="answers">
        {question.choices.map((choice, i) => {
          const fate = correct === null ? '' : i === correct ? 'correct' : 'gone';
          // The right one doesn't take a turn at dropping out.
          const turn = correct !== null && i > correct ? i - 1 : i;
          const at = fate === 'gone' ? (REVEAL.wrong[turn] ?? 0) : REVEAL.right;
          return (
            <li
              key={choice}
              className={`answer c${i} ${fate}`}
              style={{ '--i': i, '--at': `${at}s` }}
            >
              <Shape choice={i} />
              <span>{choice}</span>
              {fate === 'correct' && <span className="tick">✓</span>}
            </li>
          );
        })}
      </ul>
      {stage.name === 'reveal' && (
        <>
          {stage.fact && <p className="fact">{stage.fact}</p>}
          {stage.credit && media && (
            <p className="credit">
              {media.kind === 'picture' ? 'Picture' : 'Clip'}: {stage.credit}
            </p>
          )}
          <InOrder answers={stage.answers} />
          <Plays plays={stage.plays} />
        </>
      )}
    </>
  );
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(2)}s`;

/** Who answered, quickest first: the order the points hang on. */
function InOrder({ answers }: { answers: ShownAnswer[] }) {
  if (answers.length === 0) return <p className="lead in-order">Nobody answered.</p>;
  return (
    <ol className={`in-order ${density(answers.length)}`}>
      {answers.map(({ team, choice, ms, right, earned }, i) => (
        <li
          key={team.id}
          className={right ? 'was-right' : ''}
          style={{ '--at': `${REVEAL.order + Math.min(i, 20) * 0.05}s` }}
        >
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
          <li
            key={team.id}
            data-id={team.id}
            className={team.status === 'finished' ? 'done' : ''}
          >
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
          <li
            key={team.id}
            className={`place${i + 1}`}
            style={{ '--i': i, '--n': stage.finished.length }}
          >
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

/** Third, second, and then the winner. Equal scores share a step. */
function Final({ teams, onRemove, hear }: { teams: LiveTeam[]; onRemove: OnRemove; hear: Hear }) {
  const steps = [2, 1, 3].flatMap((place) => {
    const here = teams.filter((team) => team.place === place);
    return here.length > 0 ? [{ place, here }] : [];
  });
  const places = steps.map(({ place }) => place).join(' ');
  const [up, setUp] = useState<number>(4);
  useEffect(() => {
    const times = podiumTimes(places.split(' ').map(Number));
    const timers = [...times].map(([place, at]) =>
      setTimeout(() => {
        setUp(place);
        hear({ name: 'podium', place });
      }, at * 1000),
    );
    return () => timers.forEach(clearTimeout);
  }, [places, hear]);

  const winners = teams.filter((team) => team.place === 1);
  const rest = teams.filter((team) => team.place > 3);
  const over = up === 1;
  return (
    <div className={`finale ${rest.length > 0 ? 'with-rest' : ''} ${over ? 'over' : ''}`}>
      <div className="ceremony">
        <p className="kicker">
          {!over ? 'And now…' : winners.length > 1 ? 'The winners are' : 'The winner is'}
        </p>
        <h1 className={`winner ${density(winners.length * 4)}`}>
          {over
            ? winners.map((team) => (
                <span key={team.id}>
                  {team.emoji} {team.name}
                </span>
              ))
            : 'Who has won?'}
        </h1>
        <ol className="podium">
          {steps.map(({ place, here }) => (
            <li key={place} className={`place${place} ${up <= place ? 'up' : ''}`}>
              <div className="on-step">
                {here.slice(0, 3).map((team) => (
                  <span key={team.id}>
                    <span className="face">{team.emoji}</span>
                    <b>{team.name}</b>
                  </span>
                ))}
                {here.length > 3 && <span>and {here.length - 3} more</span>}
              </div>
              <div className="block">
                <b>{place}</b>
                <span>{score(here[0]?.score ?? 0)} points</span>
              </div>
            </li>
          ))}
        </ol>
      </div>
      {rest.length > 0 && <Standings teams={rest} onRemove={onRemove} />}
    </div>
  );
}
