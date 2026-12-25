// What goes over the WebSocket, both ways. Times are the server's, in milliseconds.
import type { SetLabel } from './sets.ts';
import type { AnswerOutcome, Joker, JokerOutcome, MediaKind } from './types.ts';
import type { HostView, ScreenView, TeamView } from './views.ts';

export type View = TeamView | ScreenView | HostView;

export type ClientMessage =
  /** Always first on a connection. A phone makes up its own secret, so that joining twice by
   * accident, on a bad connection, is still one team. */
  | { t: 'hello'; role: 'team'; code: string; token: string }
  /** The shared display and the remote. With the key, or signed in with Google, they run the game.
   * Without, a display may watch one. */
  | { t: 'hello'; role: 'screen' | 'host'; key?: string; code?: string }
  | { t: 'join'; name: string; people: number }
  /** These four are for the quiz master. */
  | { t: 'next'; step: number }
  | { t: 'pause'; on: boolean }
  | { t: 'remove'; team: string }
  | ({ t: 'create' } & NewGame)
  | { t: 'joker'; q: string; joker: Joker; target?: string }
  | { t: 'answer'; q: string; choice: number; tap: string }
  /** Nothing more to do on this screen. When every team says so, the game moves on. */
  | { t: 'ready'; step: number }
  /** From the shared display: it has the picture or the clip, or it knows that it won't get it. */
  | { t: 'shown'; step: number }
  | { t: 'ping'; c: number };

/** What the quiz master chose for a new game. */
export interface NewGame {
  /** What to call the quiz. Left out, it gets a name made up for it. */
  name?: string;
  /** The id of the set its questions come from, such as "christmas". Left out, it's all of them. */
  set?: string;
  /** Whether to put in a picture round and a music round. Left out, there is none. */
  picture?: boolean;
  music?: boolean;
}

/** A set to choose from. */
export interface OfferedSet extends SetLabel {
  /** Whether it has the questions for a whole game. */
  enough: boolean;
  /** The rounds it can have besides: whether it has enough pictures, and enough clips. */
  extras: MediaKind[];
}

export interface OpenGame {
  code: string;
  name: string;
  teams: number;
  started: boolean;
}

export type Refusal =
  | 'no-game'
  /** Only the quiz master may do this, and nobody is signed in. */
  | 'sign-in'
  | 'wrong-key'
  | 'too-many-tries'
  | 'removed'
  /** Nothing has happened for hours, and a page left open shouldn't keep the server up. */
  | 'asleep';

/** What went wrong the last time someone tried to sign in with Google. */
export type SignInProblem =
  | 'not-allowed'
  /** Google doesn't know for sure that the address is theirs. */
  | 'unverified'
  | 'cancelled'
  /** It took too long, or it didn't start in this browser. */
  | 'expired'
  | 'too-many-tries'
  | 'failed';

/** What /auth/status says, which is not over the WebSocket: how the quiz master signs in here. */
export interface SignInStatus {
  /** Where to go to sign in with Google. Null where it's the password that counts. */
  google: string | null;
  signedIn: boolean;
  /** Told once. */
  problem: { why: SignInProblem; email?: string } | null;
}

export type ServerMessage =
  | { t: 'view'; now: number; seq: number; view: View }
  /** The game is there, and wants to know who you are. */
  | { t: 'who'; maxTeamSize: number; room: string; set: SetLabel | null }
  | { t: 'home'; games: OpenGame[]; sets: OfferedSet[] }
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
