// What one socket may ask for, and what it hears back.
import { timingSafeEqual } from 'node:crypto';
import type { WebSocket } from 'ws';
import { NotEnoughQuestions } from '../game/pick.ts';
import type { ClientMessage, NewGame, Refusal } from '../game/protocol.ts';
import type { AnswerOutcome, JokerOutcome } from '../game/types.ts';
import { parseMessage } from './messages.ts';
import { clock, type Room, type Seat, send } from './room.ts';
import { hashOf, NoSuchSet, type Rooms } from './rooms.ts';

/** More than any person taps. Past it a connection is cut off. */
const MAX_MESSAGES_PER_SECOND = 40;
const MAX_WRONG_KEYS = 10;
const WRONG_KEYS_FORGOTTEN_MS = 60_000;
/** A connection that hasn't said who it is by now isn't one of ours. */
const SAY_HELLO_WITHIN_MS = 10_000;

/** Guessing the quiz master's key gets nowhere: a few tries a minute from one address. */
export class KeyCheck {
  readonly #hash: Buffer;
  readonly #wrong = new Map<string, number>();

  constructor(key: string) {
    this.#hash = Buffer.from(hashOf(key));
  }

  try(key: string, address: string): 'ok' | 'wrong-key' | 'too-many-tries' {
    const wrong = this.#wrong.get(address) ?? 0;
    if (wrong >= MAX_WRONG_KEYS) return 'too-many-tries';
    if (timingSafeEqual(this.#hash, Buffer.from(hashOf(key)))) return 'ok';
    this.#wrong.set(address, wrong + 1);
    if (wrong === 0) {
      setTimeout(() => this.#wrong.delete(address), WRONG_KEYS_FORGOTTEN_MS).unref();
    }
    return 'wrong-key';
  }
}

export function serve(socket: WebSocket, address: string, rooms: Rooms, keys: KeyCheck): void {
  let room: Room | undefined;
  let seat: Seat | undefined;
  /** The hash of the secret of a phone that has said hello and has still to join. */
  let waiting: string | undefined;
  /** Where someone with the key sits down in a game they start. */
  let asks: Seat = { role: 'host' };
  let leave = () => {};
  let hasKey = false;
  let greeted = false;
  let second = 0;
  let count = 0;

  const refuse = (why: Refusal) => {
    send(socket, { t: 'refused', why });
    socket.close(4000, why);
  };

  const enter = (into: Room, as: Seat) => {
    leave();
    room = into;
    seat = as;
    leave = into.add(socket, as);
  };

  const hello = async (m: Extract<ClientMessage, { t: 'hello' }>) => {
    if (greeted) return;
    greeted = true;
    if (m.role !== 'team' && m.key !== undefined) {
      const verdict = keys.try(m.key, address);
      if (verdict !== 'ok') return refuse(verdict);
      hasKey = true;
      if (m.role === 'screen') asks = { role: 'screen', runs: true };
      if (m.code === undefined) {
        return send(socket, { t: 'home', games: await rooms.open(), sets: rooms.sets() });
      }
    }
    const found = await rooms.find(m.code ?? '');
    // It may have hung up while the game was being picked up.
    if (socket.readyState !== socket.OPEN) return;
    if (!found) return refuse('no-game');
    if (m.role === 'host') return enter(found, { role: 'host' });
    if (m.role === 'screen') return enter(found, { role: 'screen', runs: hasKey });
    const tokenHash = hashOf(m.token);
    const team = found.game.teams.find((t) => t.tokenHash === tokenHash);
    if (team) return enter(found, { role: 'team', team: team.id });
    waiting = tokenHash;
    room = found;
    const { settings, name, set } = found.game;
    return send(socket, { t: 'who', maxTeamSize: settings.maxTeamSize, room: name, set });
  };

  const join = (m: Extract<ClientMessage, { t: 'join' }>) => {
    if (!room || waiting === undefined) return;
    // From the number of the event, so that it's never one that a team taken out had.
    const id = `t${room.game.seq + 1}`;
    const tokenHash = waiting;
    const { name, people } = m;
    const { outcome } = room.apply({ type: 'joined', team: id, name, people, tokenHash });
    if (outcome === 'full') {
      send(socket, { t: 'problem', text: 'This game is full. Join up with another team!' });
    }
    const team = room.game.teams.find((t) => t.tokenHash === tokenHash);
    if (team) enter(room, { role: 'team', team: team.id });
  };

  const create = (as: Seat, asked: NewGame) => {
    try {
      const made = rooms.create(asked);
      send(socket, { t: 'created', code: made.game.code });
      enter(made, as);
    } catch (error) {
      if (error instanceof NoSuchSet) {
        const text = 'That set of questions isn’t there any more. Reload the page to see the others.';
        return send(socket, { t: 'problem', text });
      }
      if (!(error instanceof NotEnoughQuestions)) throw error;
      send(socket, { t: 'problem', text: `${error.message}. Add some to the questions folder.` });
    }
    return undefined;
  };

  const handle = (m: ClientMessage) => {
    switch (m.t) {
      case 'ping':
        return send(socket, { t: 'pong', c: m.c, now: clock() });
      case 'hello':
        // Such as when the copies can't be reached. A page that is hung up on soon calls back.
        return void hello(m).catch((error: unknown) => {
          console.error(error);
          socket.close(1011, 'try again');
        });
      case 'join':
        return join(m);
      case 'create':
        return hasKey ? create(asks, m) : undefined;
      case 'next':
        if (hasKey && room) room.apply({ type: 'next', step: m.step });
        return undefined;
      case 'pause':
        if (hasKey && room) room.apply({ type: m.on ? 'paused' : 'unpaused' });
        return undefined;
      case 'remove':
        if (hasKey && room) room.apply({ type: 'removed', team: m.team });
        return undefined;
      case 'answer': {
        if (!room || seat?.role !== 'team') return undefined;
        const { q, choice, tap } = m;
        const { outcome, game, seq } = room.apply({ type: 'answer', team: seat.team, q, choice, tap });
        if (outcome === 'ignored') return undefined;
        const answered = outcome as AnswerOutcome;
        return send(socket, { t: 'answered', tap, outcome: answered, seq: seq ?? game.seq });
      }
      case 'ready':
        if (room && seat?.role === 'team') {
          room.apply({ type: 'ready', team: seat.team, step: m.step });
        }
        return undefined;
      case 'shown':
        room?.shown(socket, m.step);
        return undefined;
      case 'joker': {
        if (!room || seat?.role !== 'team') return undefined;
        const { t: type, ...play } = m;
        const { outcome, game } = room.apply({ type, team: seat.team, ...play });
        if (outcome === 'ignored') return undefined;
        const played = outcome as JokerOutcome;
        return send(socket, { t: 'joker', q: m.q, outcome: played, seq: game.seq });
      }
    }
  };

  socket.on('message', (data, isBinary) => {
    const now = Math.floor(clock() / 1000);
    if (now !== second) {
      second = now;
      count = 0;
    }
    count += 1;
    if (count > MAX_MESSAGES_PER_SECOND) return socket.close(4001, 'too many messages');
    const message = isBinary ? undefined : parseMessage(String(data));
    if (!message) return undefined;
    try {
      return handle(message);
    } catch (error) {
      // Such as a full disk. Nothing has changed, so the person can try again.
      console.error(error);
      return send(socket, { t: 'problem', text: 'That didn’t work. Please try again.' });
    }
  });
  const silent = setTimeout(() => {
    if (!room && !hasKey) socket.close(4002, 'no hello');
  }, SAY_HELLO_WITHIN_MS);
  socket.on('close', () => {
    clearTimeout(silent);
    leave();
  });
  socket.on('error', () => socket.terminate());
}
