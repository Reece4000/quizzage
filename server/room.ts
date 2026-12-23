// One game being played: the true state, its log, its clock, and everyone connected to it.
import { performance } from 'node:perf_hooks';
import type { WebSocket } from 'ws';
import { createGame, type Step, step } from '../game/engine.ts';
import type { ServerMessage, View } from '../game/protocol.ts';
import type { CreatedEvent, EventBody, Game, GameEvent } from '../game/types.ts';
import { hostView, screenView, teamView } from '../game/views.ts';
import { GameLog, type LogLine, type ReadLog } from './log.ts';

/** What a room needs from the server it is in. */
export interface House {
  joinUrl: (code: string) => string;
  /** Something was added to the log of this game. */
  changed: (code: string) => void;
}

/** The server's clock: the time of day, but it never jumps or runs backwards. */
export const clock = () => Math.floor(performance.timeOrigin + performance.now());

export type Seat =
  | { role: 'host' }
  /** The shared display, which runs the game if it holds the key. */
  | { role: 'screen'; runs: boolean }
  | { role: 'team'; team: string };

interface Client {
  socket: WebSocket;
  seat: Seat;
  /** The last view it was sent, so it only hears about what changes for it. */
  sent: string;
  /** A display that has the picture or the clip of this step of the game, or knows it never will. */
  shown?: number;
}

/** Views go out at most this often, so a burst of taps is answered first and shown together. */
const FLUSH_MS = 15;
/** A phone on bad Wi-Fi with this much still waiting to go out gets the next view instead. */
const MAX_WAITING_BYTES = 64 * 1024;
/**
 * A phone that comes back this soon was never gone. Going from Wi-Fi to mobile data takes a moment,
 * and some hosts cut every connection once an hour, which would be a whole room at once.
 */
const BACK_WITHIN_MS = 2000;

export class Room {
  #game: Game;
  readonly #log: GameLog;
  readonly #clients = new Set<Client>();
  readonly #house: House;
  /** Teams whose phone left a moment ago. */
  readonly #justLeft = new Map<string, NodeJS.Timeout>();
  #clock: NodeJS.Timeout | undefined;
  #flush: NodeJS.Timeout | undefined;

  private constructor(game: Game, log: GameLog, house: House) {
    this.#game = game;
    this.#log = log;
    this.#house = house;
  }

  static create(path: string, event: CreatedEvent, house: House): Room {
    const log = GameLog.create(path);
    log.append({ ...event, outcome: 'ok' });
    log.sync();
    house.changed(event.code);
    return new Room(createGame(event), log, house);
  }

  /** Rebuilds a game after a restart. Its countdown carries on from the last thing in the log. */
  static restore(path: string, { length }: ReadLog, game: Game, house: House): Room {
    const room = new Room(game, GameLog.open(path, length), house);
    room.apply({ type: 'restarted' });
    return room;
  }

  get game(): Game {
    return this.#game;
  }

  /**
   * Everything that happens to a game comes through here, one at a time: stamped with the time and
   * the next number, put through the rules, written to the log, and only then made true.
   */
  apply(body: EventBody): Step {
    const before = this.#game;
    const event = {
      ...body,
      seq: before.seq + 1,
      at: Math.max(clock(), before.at),
    } as GameEvent;
    const result = step(before, event);
    if (result.record) {
      this.#log.append({ ...event, outcome: result.outcome } as LogLine);
      this.#game = result.game;
      // A restart by itself isn't news, or a game that is over would be brought back for ever.
      if (body.type !== 'restarted') this.#house.changed(result.game.code);
      const { phase, pausedAt, step: at } = result.game;
      // The clock changed: another phase, a pause, or a restart.
      if (phase !== before.phase || pausedAt !== before.pausedAt) this.#setClock();
      if (at !== before.step) this.#log.sync();
      if (body.type === 'removed') this.#showOut(body.team);
      this.#flushSoon();
      // What came in during the pause, or before it, counts now.
      if (body.type === 'unpaused') this.#openOnceShown();
    }
    return result;
  }

  #setClock(): void {
    clearTimeout(this.#clock);
    const { phase, pausedAt, step: at } = this.#game;
    if (!('deadline' in phase) || pausedAt !== null) return;
    const left = phase.deadline - clock();
    this.#clock = setTimeout(() => {
      // Timers can be a shade early. Then look again.
      if (clock() < phase.deadline) return this.#setClock();
      try {
        this.apply({ type: 'timeup', step: at });
      } catch (error) {
        // Such as a full disk. The game stays where it is, and tries again.
        console.error(error);
        this.#clock = setTimeout(() => this.#setClock(), 1000);
      }
      return undefined;
    }, Math.max(left, 1));
  }

  // Pictures and clips --------------------------------------------------------------------------

  /** The displays the room is looking at: those that run the game, or any there is without one. */
  #leading(): Client[] {
    const displays = [...this.#clients].filter(({ seat }) => seat.role === 'screen');
    const running = displays.filter(({ seat }) => seat.role === 'screen' && seat.runs);
    return running.length > 0 ? running : displays;
  }

  /** A display has the picture or the clip of this step of the game. */
  shown(socket: WebSocket, at: number): void {
    for (const client of this.#clients) if (client.socket === socket) client.shown = at;
    this.#openOnceShown();
  }

  /** The question opens when every display has it, so that it's fair wherever people look. */
  #openOnceShown(): void {
    const { phase, step: now, pausedAt } = this.#game;
    if (phase.name !== 'cue' || pausedAt !== null) return;
    const leading = this.#leading();
    if (leading.length === 0 || leading.some((client) => client.shown !== now)) return;
    this.apply({ type: 'shown', step: now });
  }

  // Who is here --------------------------------------------------------------------------------

  add(socket: WebSocket, seat: Seat): () => void {
    const client: Client = { socket, seat, sent: '' };
    this.#clients.add(client);
    if (seat.role === 'team') this.#forgetLeaving(seat.team);
    this.#sendTo([client]);
    this.#flushSoon();
    return () => {
      if (this.#clients.delete(client) && seat.role === 'team') this.#leaving(seat.team);
      this.#flushSoon();
      // The others may have been waiting for this display only.
      if (seat.role === 'screen') this.#openOnceShown();
    };
  }

  #leaving(team: string): void {
    this.#forgetLeaving(team);
    const timer = setTimeout(() => {
      this.#justLeft.delete(team);
      this.#flushSoon();
    }, BACK_WITHIN_MS);
    this.#justLeft.set(team, timer);
  }

  #forgetLeaving(team: string): void {
    clearTimeout(this.#justLeft.get(team));
    this.#justLeft.delete(team);
  }

  /** Someone is looking at it, and it isn't over. */
  get inUse(): boolean {
    return this.#clients.size > 0 && this.#game.phase.name !== 'final';
  }

  /** Tells the phone of a team that was taken out, and hangs up. */
  #showOut(team: string): void {
    for (const client of this.#clients) {
      if (client.seat.role !== 'team' || client.seat.team !== team) continue;
      this.#clients.delete(client);
      send(client.socket, { t: 'refused', why: 'removed' });
      client.socket.close(4000, 'removed');
    }
  }

  #view({ seat }: Client, here: ReadonlySet<string>, leading: Client[]): View {
    const url = this.#house.joinUrl(this.#game.code);
    const leads = leading.some(({ seat: other }) => other === seat);
    switch (seat.role) {
      case 'team':
        return teamView(this.#game, seat.team);
      case 'screen':
        return screenView(this.#game, url, here, seat.runs, leads);
      case 'host':
        return hostView(this.#game, url, here);
    }
  }

  #flushSoon(): void {
    this.#flush ??= setTimeout(() => {
      this.#flush = undefined;
      this.#sendTo(this.#clients);
    }, FLUSH_MS);
  }

  /** Makes every message first and sends them after, so a question reaches all phones together. */
  #sendTo(clients: Iterable<Client>): void {
    const out: [Client, string][] = [];
    const here = new Set(this.#justLeft.keys());
    for (const { seat } of this.#clients) if (seat.role === 'team') here.add(seat.team);
    const leading = this.#leading();
    for (const client of clients) {
      if (client.socket.readyState !== client.socket.OPEN) continue;
      if (client.socket.bufferedAmount > MAX_WAITING_BYTES) {
        this.#flushSoon();
        continue;
      }
      const view = JSON.stringify(this.#view(client, here, leading));
      if (view !== client.sent) out.push([client, view]);
    }
    const { seq } = this.#game;
    for (const [client, view] of out) {
      client.sent = view;
      client.socket.send(`{"t":"view","now":${clock()},"seq":${seq},"view":${view}}`);
    }
  }

  close(): void {
    clearTimeout(this.#clock);
    clearTimeout(this.#flush);
    for (const timer of this.#justLeft.values()) clearTimeout(timer);
    this.#clients.clear();
    this.#log.close();
  }
}

export const send = (socket: WebSocket, message: ServerMessage) => {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
};
