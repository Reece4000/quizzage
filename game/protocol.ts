// What goes over the WebSocket, both ways. Times are the server's, in milliseconds.
import type { AnswerOutcome, Joker, JokerOutcome } from './types.ts';
import type { HostView, ScreenView, TeamView } from './views.ts';

export type View = TeamView | ScreenView | HostView;

export type ClientMessage =
  /** Always first on a connection. A phone makes up its own secret, so that joining twice by
   * accident, on a bad connection, is still one team. */
  | { t: 'hello'; role: 'team'; code: string; token: string }
  | { t: 'hello'; role: 'screen'; code: string }
  | { t: 'hello'; role: 'host'; key: string; code?: string }
  | { t: 'join'; name: string; people: number }
  | { t: 'create' }
  | { t: 'next'; step: number }
  | { t: 'joker'; q: string; joker: Joker; target?: string }
  | { t: 'answer'; q: string; choice: number; tap: string }
  | { t: 'ping'; c: number };

export interface OpenGame {
  code: string;
  teams: number;
  started: boolean;
}

export type ServerMessage =
  | { t: 'view'; now: number; seq: number; view: View }
  /** The game is there, and wants to know who you are. */
  | { t: 'who'; maxTeamSize: number }
  | { t: 'home'; games: OpenGame[] }
  | { t: 'created'; code: string }
  | { t: 'answered'; tap: string; outcome: AnswerOutcome; seq: number }
  | { t: 'joker'; q: string; outcome: JokerOutcome; seq: number }
  /** This connection can't go on: no such game, or the wrong key. */
  | { t: 'refused'; why: 'no-game' | 'wrong-key' | 'too-many-tries' }
  /** Something to tell the person, in plain words. */
  | { t: 'problem'; text: string }
  | { t: 'pong'; c: number; now: number };

/** Codes leave out vowels, so they never spell a word, and letters that are easily mixed up. */
export const CODE_LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
export const CODE = /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/;
export const MAX_NAME = 20;
