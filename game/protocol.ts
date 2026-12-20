// What goes over the WebSocket, both ways. Times are the server's, in milliseconds.
import type { AnswerOutcome, Joker, JokerOutcome } from './types.ts';
import type { HostView, ScreenView, TeamView } from './views.ts';

export type View = TeamView | ScreenView | HostView;

export type ClientMessage =
  /** Always first on a connection. A phone makes up its own secret, so that joining twice by
   * accident, on a bad connection, is still one team. */
  | { t: 'hello'; role: 'team'; code: string; token: string }
  /** The shared display. With the key it runs the game, without it it watches. */
  | { t: 'hello'; role: 'screen'; key?: string; code?: string }
  | { t: 'hello'; role: 'host'; key: string; code?: string }
  | { t: 'join'; name: string; people: number }
  /** These four are for whoever holds the key. */
  | { t: 'next'; step: number }
  | { t: 'pause'; on: boolean }
  | { t: 'remove'; team: string }
  /** `name`: what to call the quiz. Left out, it gets one made up for it. */
  | { t: 'create'; name?: string }
  | { t: 'joker'; q: string; joker: Joker; target?: string }
  | { t: 'answer'; q: string; choice: number; tap: string }
  /** Nothing more to do on this screen. When every team says so, the game moves on. */
  | { t: 'ready'; step: number }
  | { t: 'ping'; c: number };

export interface OpenGame {
  code: string;
  name: string;
  teams: number;
  started: boolean;
}

export type Refusal =
  | 'no-game'
  | 'wrong-key'
  | 'too-many-tries'
  | 'removed'
  /** Nothing has happened for hours, and a page left open shouldn't keep the server up. */
  | 'asleep';

export type ServerMessage =
  | { t: 'view'; now: number; seq: number; view: View }
  /** The game is there, and wants to know who you are. */
  | { t: 'who'; maxTeamSize: number; room: string }
  | { t: 'home'; games: OpenGame[] }
  | { t: 'created'; code: string }
  | { t: 'answered'; tap: string; outcome: AnswerOutcome; seq: number }
  | { t: 'joker'; q: string; outcome: JokerOutcome; seq: number }
  /** This connection can't go on. */
  | { t: 'refused'; why: Refusal }
  /** Something to tell the person, in plain words. */
  | { t: 'problem'; text: string }
  | { t: 'pong'; c: number; now: number };

/** Codes leave out vowels, so they never spell a word, and letters that are easily mixed up. */
export const CODE_LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
export const CODE = /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/;
export const MAX_NAME = 20;
export const MAX_ROOM_NAME = 28;
