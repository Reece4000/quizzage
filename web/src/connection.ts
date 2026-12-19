// The line to the server. It holds the last view the server sent, keeps a clock in step with the
// server's, and comes back by itself after a lock screen, a reload or a gap in the Wi-Fi.
import type { ClientMessage, OpenGame, ServerMessage, View } from '../../game/protocol.ts';
import type { Joker, JokerOutcome } from '../../game/types.ts';

/** An answer that was tapped here. It shows at once, and is confirmed when the server has it. */
export interface Tap {
  q: string;
  choice: number;
  id: string;
  /** The number the server gave it. Undefined until the server has answered. */
  seq?: number;
}

export interface PlayedJoker {
  q: string;
  joker: Joker;
  target?: string;
}

export interface Snapshot {
  /** Whether the line is up. A view can still be there when it isn't. */
  online: boolean;
  view: View | null;
  /** The game wants to know who this is. */
  who: { maxTeamSize: number } | null;
  /** The quiz master's list of games to carry on with. */
  games: OpenGame[] | null;
  refused: 'no-game' | 'wrong-key' | 'too-many-tries' | null;
  problem: string | null;
  tap: Tap | null;
  joker: PlayedJoker | null;
  /** Why the last joker wasn't played. */
  jokerRefused: { q: string; why: JokerOutcome } | null;
}

const NOTHING: Snapshot = {
  online: false,
  view: null,
  who: null,
  games: null,
  refused: null,
  problem: null,
  tap: null,
  joker: null,
  jokerRefused: null,
};

const RETRY_MS = [0, 250, 500, 1000, 2000];
const PING_MS = 4000;
/** No reply in this long means the line is dead, whatever the browser thinks. */
const GIVE_UP_MS = 3000;
const GIVE_UP_AFTER_WAKING_MS = 1200;
/** The first pings come close together, to get the clock right before the first countdown. */
const FIRST_PINGS_MS = [0, 100, 250, 500, 1000, 2000];

/** A random name for a tap or a phone. (randomUUID is missing on a plain http address.) */
export const randomId = (bytes = 12) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');

export class Connection {
  #state = NOTHING;
  readonly #listeners = new Set<() => void>();
  readonly #hello: () => ClientMessage;
  #socket: WebSocket | undefined;
  #tries = 0;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #pings: ReturnType<typeof setTimeout>[] = [];
  #watch: ReturnType<typeof setTimeout> | undefined;
  #stopped = false;
  /** How far the server's clock is ahead of this one, from the reply that travelled quickest. */
  #offset: { ms: number; trip: number } | undefined;
  #viewSeq = 0;
  /** Sent once the line is up: a name that was typed while it was down. */
  #joining: ClientMessage | undefined;

  constructor(hello: () => ClientMessage) {
    this.#hello = hello;
  }

  // For React's useSyncExternalStore.
  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };
  readonly snapshot = () => this.#state;

  #set(change: Partial<Snapshot>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }

  /** The time by the server's clock. */
  readonly now = () => Date.now() + (this.#offset?.ms ?? 0);

  // The line itself ----------------------------------------------------------------------------

  start(): () => void {
    this.#stopped = false;
    const wake = () => {
      if (document.visibilityState === 'visible') this.#wake();
    };
    document.addEventListener('visibilitychange', wake);
    addEventListener('pageshow', wake);
    addEventListener('online', wake);
    this.#connect();
    return () => {
      document.removeEventListener('visibilitychange', wake);
      removeEventListener('pageshow', wake);
      removeEventListener('online', wake);
      this.#stopped = true;
      this.#drop();
    };
  }

  #drop(): void {
    clearTimeout(this.#retry);
    clearTimeout(this.#watch);
    this.#watch = undefined;
    for (const ping of this.#pings) clearTimeout(ping);
    this.#pings = [];
    const socket = this.#socket;
    this.#socket = undefined;
    socket?.close();
  }

  #connect(): void {
    this.#drop();
    if (this.#stopped || this.#state.refused) return;
    const socket = new WebSocket(`${location.protocol.replace('http', 'ws')}//${location.host}/ws`);
    this.#socket = socket;
    // A phone with no network can wait a long time to hear that it can't connect.
    this.#watch = setTimeout(() => this.#lost(socket), GIVE_UP_MS);
    socket.addEventListener('open', () => {
      if (socket !== this.#socket) return;
      clearTimeout(this.#watch);
      this.#watch = undefined;
      this.#send(this.#hello());
      this.#pings = FIRST_PINGS_MS.map((ms) => setTimeout(() => this.#ping(), ms));
      this.#pings.push(setInterval(() => this.#ping(), PING_MS));
    });
    socket.addEventListener('message', (event) => {
      if (socket === this.#socket) this.#hear(JSON.parse(String(event.data)) as ServerMessage);
    });
    socket.addEventListener('close', () => this.#lost(socket));
  }

  #lost(socket: WebSocket): void {
    if (socket !== this.#socket) return;
    this.#drop();
    if (this.#state.online) this.#set({ online: false });
    const wait = RETRY_MS[Math.min(this.#tries, RETRY_MS.length - 1)] ?? 0;
    this.#tries += 1;
    this.#retry = setTimeout(() => this.#connect(), wait * (0.75 + Math.random() / 2));
  }

  /** The phone was unlocked, or is back on the Wi-Fi. Find out at once if the line still works. */
  #wake(): void {
    this.#tries = 0;
    if (this.#socket?.readyState === WebSocket.OPEN) {
      this.#offset = undefined;
      this.#ping(GIVE_UP_AFTER_WAKING_MS);
    } else if (this.#socket?.readyState !== WebSocket.CONNECTING) this.#connect();
  }

  #ping(patience = GIVE_UP_MS): void {
    const socket = this.#socket;
    if (!socket) return;
    this.#send({ t: 'ping', c: Date.now() });
    this.#watch ??= setTimeout(() => this.#lost(socket), patience);
  }

  #send(message: ClientMessage): void {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
  }

  #hear(message: ServerMessage): void {
    clearTimeout(this.#watch);
    this.#watch = undefined;
    switch (message.t) {
      case 'pong': {
        const trip = Date.now() - message.c;
        if (!this.#offset || trip <= this.#offset.trip) {
          this.#offset = { ms: message.now - message.c - trip / 2, trip };
        } else this.#offset.trip += 1; // An old reading slowly makes room for a new one.
        break;
      }
      case 'view': {
        // A first guess at the clock, until the first pong.
        this.#offset ??= { ms: message.now - Date.now(), trip: Infinity };
        this.#viewSeq = message.seq;
        const fresh = !this.#state.online;
        this.#tries = 0;
        this.#joining = undefined;
        const { view } = message;
        this.#set({
          online: true,
          who: null,
          games: null,
          problem: null,
          view,
          tap: this.#tapAfter(view, fresh),
          joker: this.#jokerAfter(view, fresh),
        });
        break;
      }
      case 'answered': {
        const { tap } = this.#state;
        if (tap?.id !== message.tap) break;
        // What it changed is in a view. Until that is here the tap stays on show.
        const changes = ['locked', 'right', 'wrong'].includes(message.outcome);
        const seen = this.#viewSeq >= message.seq;
        this.#set({ tap: changes && !seen ? { ...tap, seq: message.seq } : null });
        break;
      }
      case 'joker': {
        const { joker } = this.#state;
        if (joker?.q !== message.q || message.outcome === 'played') break;
        this.#set({ joker: null, jokerRefused: { q: message.q, why: message.outcome } });
        break;
      }
      case 'who':
        this.#tries = 0;
        this.#set({ online: true, who: message, view: null });
        if (this.#joining) this.#send(this.#joining);
        break;
      case 'home':
        this.#tries = 0;
        this.#set({ online: true, games: message.games });
        break;
      case 'created':
        history.replaceState(null, '', `/host/${message.code}`);
        break;
      case 'refused':
        this.#set({ refused: message.why, view: null });
        this.#drop();
        break;
      case 'problem':
        this.#joining = undefined;
        this.#set({ problem: message.text });
        break;
    }
  }

  /** Is the tap still news? If the line was down, send it again: the server knows it by its id. */
  #tapAfter(view: View, fresh: boolean): Tap | null {
    const { tap } = this.#state;
    if (!tap || view.role !== 'team' || !('question' in view.stage)) return null;
    const { stage } = view;
    if (stage.name === 'reveal' || stage.question?.q !== tap.q) return null;
    if (tap.seq !== undefined && this.#viewSeq >= tap.seq) return null;
    if (stage.name === 'answer' && stage.locked !== null) return null;
    if (fresh) this.#send({ t: 'answer', q: tap.q, choice: tap.choice, tap: tap.id });
    return tap;
  }

  #jokerAfter(view: View, fresh: boolean): PlayedJoker | null {
    const { joker } = this.#state;
    if (!joker || view.role !== 'team' || view.stage.name !== 'joker') return null;
    if (view.stage.q !== joker.q || view.stage.played) return null;
    if (fresh) this.#send({ t: 'joker', ...joker });
    return joker;
  }

  // What people do ------------------------------------------------------------------------------

  join(name: string, people: number): void {
    this.#joining = { t: 'join', name, people };
    this.#set({ problem: null });
    this.#send(this.#joining);
  }

  answer(q: string, choice: number): void {
    const { tap } = this.#state;
    if (tap?.q === q) return;
    const id = randomId();
    this.#set({ tap: { q, choice, id } });
    this.#send({ t: 'answer', q, choice, tap: id });
  }

  play(joker: PlayedJoker): void {
    if (this.#state.joker?.q === joker.q) return;
    this.#set({ joker, jokerRefused: null });
    this.#send({ t: 'joker', ...joker });
  }

  create(): void {
    this.#set({ problem: null });
    this.#send({ t: 'create' });
  }

  next(step: number): void {
    this.#send({ t: 'next', step });
  }
}
