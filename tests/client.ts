// A phone, a big screen or a quiz master without a browser, for tests and for the load test.
import { once } from 'node:events';
import WebSocket from 'ws';
import type { ClientMessage, ServerMessage, View } from '../game/protocol.ts';
import type { HostView, ScreenView, TeamView } from '../game/views.ts';

type Of<T extends ServerMessage['t']> = Extract<ServerMessage, { t: T }>;

export class TestClient<V extends View = View> {
  socket: WebSocket;
  /** Everything it was ever sent, as text. */
  received: string[] = [];
  view: V | undefined;
  #taps = 0;
  #waiting = new Set<{ test: (message: ServerMessage) => boolean; done: (m: ServerMessage) => void }>();

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on('message', (data) => {
      const text = String(data);
      this.received.push(text);
      const message = JSON.parse(text) as ServerMessage;
      if (message.t === 'view') this.view = message.view as V;
      for (const wait of this.#waiting) if (wait.test(message)) wait.done(message);
    });
  }

  /** `headers`: what a browser sends by itself, such as its cookies. */
  static async open<V extends View>(
    url: string,
    hello: ClientMessage,
    headers: Record<string, string> = {},
  ): Promise<TestClient<V>> {
    const client = new TestClient<V>(new WebSocket(`${url.replace('http', 'ws')}/ws`, { headers }));
    await once(client.socket, 'open');
    client.send(hello);
    return client;
  }

  static async team(
    url: string,
    code: string,
    name: string,
    token = `token-of-${name.replaceAll(/\W/g, '-')}-`.padEnd(24, 'x'),
  ) {
    const client = await TestClient.open<TeamView>(url, { t: 'hello', role: 'team', code, token });
    const first = await client.next((m) => m.t === 'who' || m.t === 'view');
    if (first.t === 'who') {
      client.send({ t: 'join', name, people: 2 });
      await client.until(() => true);
    }
    return client;
  }

  /** A display that only watches. */
  static async screen(url: string, code: string) {
    const client = await TestClient.open<ScreenView>(url, { t: 'hello', role: 'screen', code });
    await client.until(() => true);
    return client;
  }

  /** A quiz master: of this game, or of a new one. */
  static async host(url: string, key: string, code?: string) {
    const hello = { t: 'hello', role: 'host', key } as const;
    const client = await TestClient.open<HostView>(url, code ? { ...hello, code } : hello);
    if (!code) {
      await client.next((m) => m.t === 'home');
      client.send({ t: 'create' });
    }
    await client.until(() => true);
    return client;
  }

  send(message: ClientMessage | string) {
    this.socket.send(typeof message === 'string' ? message : JSON.stringify(message));
  }

  /** The first message from now on that passes. */
  next(test: (message: ServerMessage) => boolean, ms = 5000): Promise<ServerMessage> {
    return new Promise((resolve, reject) => {
      const wait = {
        test,
        done: (message: ServerMessage) => {
          clearTimeout(timer);
          this.#waiting.delete(wait);
          resolve(message);
        },
      };
      const timer = setTimeout(() => {
        this.#waiting.delete(wait);
        reject(new Error(`Nothing like that came. The last was ${this.received.at(-1)}`));
      }, ms);
      this.#waiting.add(wait);
    });
  }

  /** Waits for a view that passes, unless the last one already does. */
  async until(test: (view: V) => boolean, ms = 5000): Promise<V> {
    if (this.view && test(this.view)) return this.view;
    await this.next((m) => m.t === 'view' && test(m.view as V), ms);
    return this.view as V;
  }

  async stage<N extends V['stage']['name']>(name: N, ms?: number) {
    const { stage } = await this.until((view) => view.stage.name === name, ms);
    return stage as Extract<V['stage'], { name: N }>;
  }

  async answer(q: string, choice: number, tap = `tap${(this.#taps += 1)}`): Promise<Of<'answered'>> {
    const heard = this.next((m) => m.t === 'answered' && m.tap === tap);
    this.send({ t: 'answer', q, choice, tap });
    return (await heard) as Of<'answered'>;
  }

  async close() {
    const closed = once(this.socket, 'close');
    this.socket.close();
    await closed;
  }
}
