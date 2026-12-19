// The big screen. Everyone in the room reads it, so it holds nothing to tap.
import { renderSVG } from 'uqr';
import { JOKERS, type Joker } from '../../game/types.ts';
import type { Place, RoomStage, ScreenView, ShownPlay, TeamLabel } from '../../game/views.ts';
import { categoryName, JOKER_WORDS, ordinal, score, signed } from '../../game/words.ts';
import { useAwake, useGame } from './game.tsx';
import {
  Countdown,
  JokerIcon,
  Message,
  OfflineNote,
  roundTitle,
  RoundRule,
  Shape,
  TeamName,
} from './parts.tsx';

type Stage<N extends RoomStage['name']> = Extract<RoomStage, { name: N }>;

export function Screen() {
  const { view } = useGame();
  useAwake();
  return (
    <main className={`screen on-${view?.role === 'screen' ? view.stage.name : 'nothing'}`}>
      <OfflineNote />
      {view?.role === 'screen' ? <Now view={view} /> : <Message title="Finding the quiz…" />}
    </main>
  );
}

function Now({ view }: { view: ScreenView }) {
  const { stage } = view;
  switch (stage.name) {
    case 'lobby':
      return <Lobby view={view} stage={stage} />;
    case 'intro':
      return <RoundRule where={stage.where} />;
    case 'joker':
      return <PickJokers stage={stage} />;
    case 'answer':
      return <Question stage={stage} />;
    case 'reveal':
      return <Reveal stage={stage} />;
    case 'scores':
      return (
        <>
          <h1>Scores after {roundTitle(stage.where).toLowerCase()}</h1>
          <Standings places={stage.standings} />
        </>
      );
    case 'speed':
      return <Race stage={stage} />;
    case 'speedResults':
      return <SpeedResults stage={stage} />;
    case 'final':
      return <Final stage={stage} />;
  }
}

/** Lists get denser as a room fills up, so that every team always fits. */
const density = (count: number) => (count > 30 ? 'packed' : count > 12 ? 'dense' : '');

function Lobby({ view, stage }: { view: ScreenView; stage: Stage<'lobby'> }) {
  const { teams } = stage;
  return (
    <>
      <section className="scan">
        <img
          className="qr"
          alt={`QR code for ${view.joinUrl}`}
          src={`data:image/svg+xml,${encodeURIComponent(renderSVG(view.joinUrl, { border: 2 }))}`}
        />
        <p>
          or go to <b>{view.joinUrl.replace(/^https?:\/\//, '').replace(/\/\w+$/, '')}</b>
          <br />
          and type <b className="code">{view.code}</b>
        </p>
      </section>
      <section>
        <h1>Scan to play</h1>
        <p className="lead">One phone for each team of 1 to 3 people.</p>
        {teams.length === 0 ? (
          <p className="lead">Waiting for the first team…</p>
        ) : (
          <>
            <p className="lead">
              {teams.length} {teams.length === 1 ? 'team is' : 'teams are'} in:
            </p>
            <ul className={`chips ${density(teams.length)}`}>
              {teams.map((team) => (
                <li key={team.id}>
                  <TeamName team={team} />
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </>
  );
}

const Top = ({ stage }: { stage: Stage<'joker'> | Stage<'answer'> }) => (
  <div className="top">
    <p className="kicker">
      {roundTitle(stage.where)} · Question {stage.where.question} of {stage.where.questions}
      {stage.name === 'answer' && <> · {categoryName(stage.question.category)}</>}
    </p>
    <Countdown deadline={stage.deadline} seconds={stage.seconds} />
  </div>
);

function PickJokers({ stage }: { stage: Stage<'joker'> }) {
  return (
    <>
      <Top stage={stage} />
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
      <TeamChips teams={stage.teams} isDone={(team) => team.ready} isOut={() => false} />
    </>
  );
}

function TeamChips<T extends TeamLabel>({
  teams,
  isDone,
  isOut,
}: {
  teams: T[];
  isDone: (team: T) => boolean;
  isOut: (team: T) => boolean;
}) {
  return (
    <ul className={`chips status ${density(teams.length)}`}>
      {teams.map((team) => (
        <li key={team.id} className={isOut(team) ? 'out' : isDone(team) ? 'done' : ''}>
          <TeamName team={team} />
          {isOut(team) ? ' ✋' : isDone(team) ? ' ✓' : ''}
        </li>
      ))}
    </ul>
  );
}

const DID: Record<Joker, string> = {
  fifty: 'plays 50/50',
  double: 'goes double',
  thief: 'steals from',
  block: 'blocks',
};

function Plays({ plays }: { plays: ShownPlay[] }) {
  if (plays.length === 0) return null;
  return (
    <ul className={`plays ${density(plays.length)}`}>
      {plays.map(({ team, joker, target, stolen }) => (
        <li key={team.id}>
          <JokerIcon joker={joker} />
          <TeamName team={team} /> {DID[joker]} {target && <TeamName team={target} />}
          {stolen !== undefined && <b className={stolen < 0 ? 'minus' : ''}>{signed(stolen)}</b>}
        </li>
      ))}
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

function Question({ stage }: { stage: Stage<'answer'> }) {
  return (
    <>
      <Top stage={stage} />
      <h1 className="question">{stage.question.text}</h1>
      <Choices choices={stage.question.choices} />
      <Plays plays={stage.plays} />
      <TeamChips
        teams={stage.teams}
        isDone={(team) => team.answered}
        isOut={(team) => team.blocked}
      />
    </>
  );
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(2)}s`;

function Reveal({ stage }: { stage: Stage<'reveal'> }) {
  const { answers, question, correct, fact, plays, standings } = stage;
  return (
    <>
      <div className="left">
        <h1 className="question">{question.text}</h1>
        <Choices choices={question.choices} correct={correct} />
        {fact && <p className="fact">{fact}</p>}
        <Plays plays={plays} />
        <ol className="leaders">
          {standings.slice(0, 5).map((team) => (
            <li key={team.id}>
              {ordinal(team.place)} <TeamName team={team} /> <b>{score(team.score)}</b>
            </li>
          ))}
        </ol>
      </div>
      <div className="right">
        <h2>{answers.length > 0 ? 'Who was quickest' : 'Nobody answered'}</h2>
        <ol className={`order ${density(answers.length)}`}>
          {answers.map(({ team, choice, ms, right, earned }) => (
            <li key={team.id} className={right ? 'right' : 'wrong'}>
              <span className={`answer c${choice}`}>
                <Shape choice={choice} />
              </span>
              <TeamName team={team} />
              <span className="time">{seconds(ms)}</span>
              <b className={earned < 0 ? 'minus' : ''}>{signed(earned)}</b>
            </li>
          ))}
        </ol>
      </div>
    </>
  );
}

function Standings({ places, from = 0 }: { places: Place[]; from?: number }) {
  return (
    <ol className={`standings ${density(places.length)}`}>
      {places.slice(from).map((team) => (
        <li key={team.id} className={`place${team.place}`}>
          <span className="place">{team.place}</span>
          <TeamName team={team} />
          <b className={team.score < 0 ? 'minus' : ''}>{score(team.score)}</b>
        </li>
      ))}
    </ol>
  );
}

function Race({ stage }: { stage: Stage<'speed'> }) {
  const { where, teams, deadline } = stage;
  return (
    <>
      <div className="top">
        <div>
          <p className="kicker">{roundTitle(where)}</p>
          <h1>Go, go, go!</h1>
        </div>
        <Countdown deadline={deadline} seconds={stage.seconds} />
      </div>
      <ul className={`race ${density(teams.length)}`}>
        {teams.map((team) => (
          <li key={team.id} className={team.finished ? 'done' : ''}>
            <span className="name">{team.name}</span>
            <span className="track">
              <span className="runner" style={{ '--part': team.done / where.questions }}>
                {team.emoji}
              </span>
            </span>
            <b>{team.finished ? ordinal(team.finished) : ''}</b>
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

function Final({ stage }: { stage: Stage<'final'> }) {
  const winners = stage.standings.filter((team) => team.place === 1);
  return (
    <>
      <p className="kicker">{winners.length > 1 ? 'The winners are' : 'The winner is'}</p>
      <h1 className="winner">
        🏆{' '}
        {winners.map((team) => (
          <span key={team.id}>
            {team.emoji} {team.name}{' '}
          </span>
        ))}
        🏆
      </h1>
      <p className="lead">with {score(winners[0]?.score ?? 0)} points</p>
      <Standings places={stage.standings} from={winners.length} />
    </>
  );
}
