// Pieces that more than one screen uses.
import type { ReactNode } from 'react';
import type { SetLabel } from '../../game/sets.ts';
import type { Joker, MediaKind } from '../../game/types.ts';
import type { Clock, TeamLabel, Where } from '../../game/views.ts';
import { BIG_SCREEN, JOKER_WORDS, payTable, ruleOf, signed } from '../../game/words.ts';
import { useGame, useTimeLeft } from './game.tsx';

export const LETTERS = ['A', 'B', 'C', 'D'];

/** Each answer has a shape, a colour and a letter of its own: bauble, present, star, tree. */
const SHAPES = [
  <circle key="bauble" cx="50" cy="50" r="44" />,
  <rect key="present" x="8" y="8" width="84" height="84" rx="8" />,
  <path key="star" d="M50 1 66 28l32 7-22 24 4 33-30-13-30 13 4-33L2 35l32-7z" />,
  <path key="tree" d="M50 3 97 92H3z" />,
];
/** Where the letter sits, as a triangle is widest lower down. */
const LETTER_Y = [66, 66, 67, 82];

export function Shape({ choice }: { choice: number }) {
  return (
    <svg className="shape" viewBox="0 0 100 100" aria-hidden="true">
      {SHAPES[choice]}
      <text x="50" y={LETTER_Y[choice]}>
        {LETTERS[choice]}
      </text>
    </svg>
  );
}

export function Countdown({ clock: { deadline, seconds, stoppedAt } }: { clock: Clock }) {
  const left = useTimeLeft(deadline, stoppedAt);
  const whole = Math.ceil(left / 1000);
  const part = Math.min(1, left / (seconds * 1000));
  return (
    <div
      className={`countdown ${whole <= 5 ? 'hurry' : ''} ${whole > 99 ? 'long' : ''}`}
      style={{ '--part': part }}
      role="timer"
      aria-label={`${whole} seconds left`}
    >
      <span>{whole}</span>
    </div>
  );
}

export const TeamName = ({ team }: { team: TeamLabel }) => (
  <span className="team-name">
    <span aria-hidden="true">{team.emoji}</span> <b>{team.name}</b>
  </span>
);

/** What the questions of this quiz are about. */
export const SetName = ({ set: { emoji, name } }: { set: SetLabel }) => (
  <p className="set">
    <span aria-hidden="true">{emoji}</span> {name}
  </p>
);

/** The longest questions are set smaller, so that they and their answers always fit. */
export const QuestionText = ({ text }: { text: string }) => (
  <h1 className={`question ${text.length > 70 ? 'long' : ''}`}>{text}</h1>
);

export const JokerIcon = ({ joker }: { joker: Joker }) => (
  <span className={`joker-icon ${joker}`} aria-hidden="true">
    {JOKER_WORDS[joker].icon}
  </span>
);

const TITLES = {
  round: 'Round',
  speed: 'Speed round',
  picture: 'Picture round',
  music: 'Music round',
};

/** There is one picture round and one music round at most, so those have no number. */
export const roundTitle = ({ plan, number }: Where) =>
  plan.kind === 'round' || plan.kind === 'speed'
    ? `${TITLES[plan.kind]} ${number}`
    : TITLES[plan.kind];

/** Whether the questions of this round come with something on the big screen. */
export const mediaIn = ({ plan }: Where): MediaKind | null =>
  plan.kind === 'picture' || plan.kind === 'music' ? plan.kind : null;

/** "Look at the big screen", in a round that has something there. */
export function BigScreen({ where }: { where: Where }) {
  const kind = mediaIn(where);
  if (!kind) return null;
  return (
    <p className="hint big-screen">
      <span aria-hidden="true">{BIG_SCREEN[kind].icon}</span> {BIG_SCREEN[kind].now}
    </p>
  );
}

/** What a round is called, how it scores in one sentence, and the numbers. */
export function RoundRule({ where }: { where: Where }) {
  const { plan, questions } = where;
  return (
    <div className="round-rule">
      <p className="kicker">{roundTitle(where)}</p>
      <h1>{plan.name}</h1>
      <p className="rule">{ruleOf(plan, questions)}</p>
      <ul className="pay">
        {payTable(plan).map(([who, pays]) => (
          <li key={who} className={pays < 0 ? 'minus' : ''}>
            <span>{who}</span>
            <b>{plan.kind === 'speed' ? `${pays} ${pays === 1 ? 'joker' : 'jokers'}` : signed(pays)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Says so when the line is down. The last screen stays up behind it. */
export function OfflineNote() {
  const { online, refused } = useGame();
  if (online || refused) return null;
  return (
    <output className="offline">Reconnecting…</output>
  );
}

export function Message({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="message">
      <h1>{title}</h1>
      {children}
    </div>
  );
}
