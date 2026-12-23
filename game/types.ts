// The shapes the rules work on. Nothing in game/ does any I/O: no clock, no randomness of its
// own, no files. The server stamps events with a time and a number, and the rules do the rest.
import type { SetLabel } from './sets.ts';
import type { RoundKind, Settings } from './settings.ts';

export const JOKERS = ['fifty', 'double', 'thief', 'block'] as const;
export type Joker = (typeof JOKERS)[number];
/** How many of each joker. */
export type Hand = Record<Joker, number>;

/** What a question can have besides words. Both are for the shared display alone. */
export const MEDIA = ['picture', 'music'] as const;
export type MediaKind = (typeof MEDIA)[number];

export interface Media {
  kind: MediaKind;
  /** Its name in questions/media/. It may say what the answer is, so it never leaves the server. */
  file: string;
  /** What the display asks for instead: made up for this one game, so it says nothing. */
  key: string;
  /** Who made it and under what licence, if the licence wants that said. */
  credit?: string;
}

/** One question as a game uses it: answers already shuffled. Never sent to anyone as it is. */
export interface Question {
  id: string;
  category: string;
  difficulty: number;
  text: string;
  choices: string[];
  /** Which of `choices` is right. */
  correct: number;
  /** The two wrong answers a 50/50 takes away. */
  removes: number[];
  fact?: string;
  media?: Media;
}

export interface Round {
  kind: RoundKind;
  questions: Question[];
}

/** A team is one phone, shared by 1 to 3 people. */
export interface Team {
  id: string;
  name: string;
  emoji: string;
  people: number;
  /** A hash of the secret the team's phone holds. Stays on the server. */
  tokenHash: string;
  /** Can go below zero. */
  score: number;
  /** What its score was when the round began. */
  roundStart: number;
  jokers: Hand;
}

export interface Play {
  team: string;
  joker: Joker;
  target?: string;
}

export interface Answer {
  team: string;
  choice: number;
  /** The event's number. Points hang on who was first, and this is what settles it. */
  seq: number;
  /** How long after the question opened, in milliseconds. */
  ms: number;
}

/** What one question did for one team. */
export interface TeamResult {
  /** null when the team gave no answer. */
  right: boolean | null;
  /** Among the right answers, from 1 for the quickest. null when not right. */
  place: number | null;
  /** What the team's own answer was worth, with an x2 counted in. Less than 0 is points off. */
  earned: number;
  /** What its thief brought in, which can be points off too. */
  stolen: number;
  stolenBy: string | null;
  blockedBy: string | null;
  /** What was added to the team's score. */
  gained: number;
}

/** How far a team has got in a speed round. Right or wrong, every answer brings a new question. */
export interface Run {
  /** The question the team is on. After the last of the round they come round again. */
  index: number;
  /** How many it has got right. */
  right: number;
  /** No answer counts before this time, so that guessing doesn't beat reading. */
  waitUntil: number;
  /** Set when the team has got enough right. */
  ms: number | null;
}

/** When a phase began, and when the game moves on from it by itself. */
export interface Timed {
  startedAt: number;
  deadline: number;
}

interface OnRound {
  round: number;
}

/** A phase that ends as soon as every team says it's ready, or when its time is up. */
interface Waits {
  ready: string[];
}

interface OnQuestion extends OnRound {
  index: number;
  plays: Play[];
}

export type TimedPhase =
  | ({ name: 'intro' } & OnRound & Waits & Timed)
  /** 3, 2, 1, before a speed round. */
  | ({ name: 'countdown' } & OnRound & Timed)
  | ({ name: 'joker' } & OnQuestion & Waits & Timed)
  /** The display is getting hold of a picture or a clip. The question opens when it has it. */
  | ({ name: 'cue' } & OnQuestion & Timed)
  | ({ name: 'answer'; answers: Answer[] } & OnQuestion & Timed)
  | ({ name: 'reveal'; answers: Answer[]; results: Record<string, TeamResult> } & OnQuestion &
      Waits &
      Timed)
  | ({ name: 'scores' } & OnRound & Waits & Timed)
  | ({ name: 'speed'; runs: Record<string, Run>; finished: string[] } & OnRound & Timed)
  | ({
      name: 'speedResults';
      runs: Record<string, Run>;
      finished: string[];
      /** The jokers each finishing team won. */
      won: Record<string, Hand>;
    } & OnRound &
      Waits &
      Timed);

export type Phase = { name: 'lobby' } | TimedPhase | { name: 'final' };

export interface Game {
  code: string;
  /** What people call this quiz. Empty in a log from before quizzes had names. */
  name: string;
  /** The set its questions came from. null when they came from all of them. */
  set: SetLabel | null;
  createdAt: number;
  settings: Settings;
  rounds: Round[];
  teams: Team[];
  phase: Phase;
  /** Goes up by one at each change of phase, so a message meant for an earlier one can be told. */
  step: number;
  /** When the game was paused, if it is. Nothing counts until it goes on. */
  pausedAt: number | null;
  /** What became of each tap on this question, so the same tap sent again changes nothing. */
  taps: Record<string, { outcome: AnswerOutcome; seq: number }>;
  /** Number and time of the last event. */
  seq: number;
  at: number;
}

export interface Stamp {
  /** 1, 2, 3 ... in the order the server took them. */
  seq: number;
  /** The server's clock when it arrived, in milliseconds. */
  at: number;
}

export interface CreatedEvent extends Stamp {
  type: 'created';
  code: string;
  name?: string;
  set?: SetLabel;
  settings: Settings;
  rounds: Round[];
}

export type EventBody =
  | { type: 'joined'; team: string; name: string; people: number; tokenHash: string }
  | { type: 'next'; step: number }
  | { type: 'timeup'; step: number }
  | { type: 'joker'; team: string; q: string; joker: Joker; target?: string }
  | { type: 'answer'; team: string; q: string; choice: number; tap: string }
  /** The team doesn't need the rest of this phase: no joker this time, or it has read enough. */
  | { type: 'ready'; team: string; step: number }
  | { type: 'removed'; team: string }
  /** The shared display has the picture or the clip, and the room can see or hear it from now. */
  | { type: 'shown'; step: number }
  | { type: 'paused' }
  | { type: 'unpaused' }
  /** The server came back after a restart. */
  | { type: 'restarted' };

export type GameEvent = EventBody & Stamp;

export type AnswerOutcome =
  | 'locked' // the team's answer
  | 'already' // the team had already answered
  | 'late' // after the deadline, or the question is over
  | 'paused' // nothing counts now; tap again when the game goes on
  | 'blocked' // the team can't answer this one
  | 'removed' // a 50/50 took that answer away
  | 'right' // speed round: on to the next
  | 'wrong' // speed round: on to the next too, but it doesn't count
  | 'wait'; // speed round: too soon after a wrong answer

export type JokerOutcome =
  | 'played'
  | 'paused'
  | 'too-late' // jokers aren't being picked for that question
  | 'already' // the team has already played one on this question
  | 'spent'
  | 'taken' // another team got to that target first
  | 'no-target';

export type Outcome = AnswerOutcome | JokerOutcome | 'ok' | 'full' | 'ignored' | 'no-teams';

/** Which question, by round and place in the round, both from 0. */
export const questionKey = (round: number, index: number) => `${round}.${index}`;
