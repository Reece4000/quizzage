// Puts it together: one port for the pages and the WebSocket.
import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import { CODE_LETTERS } from '../game/protocol.ts';
import { type Config, networkAddresses } from './config.ts';
import { KeyCheck, serve } from './connection.ts';
import { type Handler, pathOf, serveFiles } from './files.ts';
import { Keeper } from './keep.ts';
import { isMedia, serveMedia } from './media.ts';
import { clock, send } from './room.ts';
import { Rooms } from './rooms.ts';
import { GoogleSignIn, isForQuizMaster, sendStatus } from './sign-in.ts';

export interface Running {
  port: number;
  /** Where phones can reach it, as the QR code says. */
  url: string;
  /** Undefined where the quiz master signs in with Google. */
  hostKey: string | undefined;
  close: () => Promise<void>;
}

/** The key made up the first time, and kept so the quiz master's page survives a restart. */
function keptKey(dataDir: string): string {
  const path = join(dataDir, 'host-key');
  if (existsSync(path)) return readFileSync(path, 'utf8').trim();
  const key = Array.from({ length: 12 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  writeFileSync(path, `${key}\n`, { mode: 0o600 });
  return key;
}

/** A phone that has been silent for a whole one of these is gone, however open its line looks. */
const CHECK_EVERY_MS = 3000;
/** A page left open on a game that nobody has played for this long is sent to sleep. */
const ASLEEP_AFTER_MS = 8 * 60 * 60 * 1000;

/** Who is calling. Only the addresses our own host wrote down are believed. */
export function callerOf(request: IncomingMessage, proxies: number): string {
  const direct = request.socket.remoteAddress ?? '';
  if (proxies === 0) return direct;
  const passedOn = String(request.headers['x-forwarded-for'] ?? '').split(',');
  return passedOn.at(-proxies)?.trim() || direct;
}

export async function startServer(config: Config): Promise<Running> {
  const http = createServer();
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096 });

  let handler: Handler;
  let closeDev = async () => {};
  if (config.dev) {
    const { createServer: createVite } = await import('vite');
    const vite = await createVite({
      server: { middlewareMode: true, hmr: { server: http }, allowedHosts: true },
    });
    handler = (request, response) => vite.middlewares(request, response);
    closeDev = () => vite.close();
  } else {
    handler = serveFiles(config.pagesDir);
  }
  const gamesDir = join(config.dataDir, 'games');
  mkdirSync(gamesDir, { recursive: true, mode: 0o700 });
  const keeper = config.copiesDir ? new Keeper(config.copiesDir, gamesDir) : undefined;

  let port = config.port;
  // Looked up each time it's needed, as a laptop may change networks while this runs.
  const url = () => config.publicUrl ?? `http://${networkAddresses()[0] ?? 'localhost'}:${port}`;
  const google = config.google && new GoogleSignIn(config.google, url());
  // With Google there is no key at all, or it would be a second way in.
  const hostKey = google ? undefined : (config.hostKey ?? keptKey(config.dataDir));
  const keys = hostKey === undefined ? undefined : new KeyCheck(hostKey);
  const house = {
    joinUrl: (code: string) => `${url()}/${code}`,
    changed: (code: string) => keeper?.changed(`${code}.jsonl`),
  };
  const rooms = new Rooms(config, gamesDir, house, keeper);

  http.on('request', (request, response) => {
    if (isMedia(request.url)) return serveMedia(request, response, rooms, config.questionsDir);
    if (request.url === '/status') {
      // For whoever wants to update the server: not in the middle of a game.
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return response.end(JSON.stringify({ inUse: rooms.inUse() }));
    }
    if (!google) {
      if (pathOf(request) !== '/auth/status') return handler(request, response);
      return sendStatus(response, { google: null, signedIn: false, problem: null });
    }
    if (google.handle(request, response, callerOf(request, config.proxies))) return undefined;
    const locked = isForQuizMaster(pathOf(request)) && !google.isSignedIn(request);
    // The page itself then asks them to sign in.
    return handler(request, response, locked ? 401 : 200);
  });

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(config.port, resolve);
  });
  ({ port } = http.address() as AddressInfo);

  http.on('upgrade', (request, socket, head) => {
    if (request.url !== '/ws') {
      // In development Vite has a socket of its own.
      if (!config.dev) socket.destroy();
      return;
    }
    const entry = keys ? { keys } : { signedIn: google?.mayRun(request) ?? false };
    sockets.handleUpgrade(request, socket, head, (ws) => {
      serve(ws, callerOf(request, config.proxies), rooms, entry);
      const opened = clock();
      let alive = true;
      ws.on('pong', () => (alive = true));
      ws.on('message', () => (alive = true));
      const check = setInterval(() => {
        if (!alive) return ws.terminate();
        if (clock() - Math.max(opened, rooms.lastEvent()) > ASLEEP_AFTER_MS) {
          send(ws, { t: 'refused', why: 'asleep' });
          return ws.close(4000, 'asleep');
        }
        alive = false;
        return ws.ping();
      }, CHECK_EVERY_MS);
      ws.on('close', () => clearInterval(check));
    });
  });

  return {
    port,
    url: url(),
    hostKey,
    close: async () => {
      const closed = new Promise((resolve) => {
        http.close(resolve);
      });
      // Hang up last. Phones call back at once, and whoever answers then needs the whole log. A tap
      // that comes in meanwhile isn't confirmed, so the phone sends it again.
      for (const ws of sockets.clients) ws.pause();
      rooms.close();
      await keeper?.close();
      for (const ws of sockets.clients) ws.terminate();
      await closeDev();
      http.closeAllConnections();
      await closed;
    },
  };
}
