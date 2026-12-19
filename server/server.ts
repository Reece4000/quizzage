// Puts it together: one port for the pages and the WebSocket.
import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import { CODE_LETTERS } from '../game/protocol.ts';
import { type Config, networkAddresses } from './config.ts';
import { KeyCheck, serve } from './connection.ts';
import { type Handler, serveFiles } from './files.ts';
import { Rooms } from './rooms.ts';

export interface Running {
  port: number;
  /** Where phones can reach it, as the QR code says. */
  url: string;
  hostKey: string;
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
    handler = vite.middlewares;
    closeDev = () => vite.close();
  } else {
    handler = serveFiles(config.pagesDir);
  }
  http.on('request', handler);

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(config.port, resolve);
  });
  const { port } = http.address() as AddressInfo;

  // Looked up each time it's needed, as a laptop may change networks while this runs.
  const url = () => config.publicUrl ?? `http://${networkAddresses()[0] ?? 'localhost'}:${port}`;
  const hostKey = config.hostKey ?? keptKey(config.dataDir);
  const keys = new KeyCheck(hostKey);
  const rooms = new Rooms(config, (code) => `${url()}/${code}`);
  rooms.pickUp();

  http.on('upgrade', (request, socket, head) => {
    if (request.url !== '/ws') {
      // In development Vite has a socket of its own.
      if (!config.dev) socket.destroy();
      return;
    }
    sockets.handleUpgrade(request, socket, head, (ws) => {
      serve(ws, request.socket.remoteAddress ?? '', rooms, keys);
      let alive = true;
      ws.on('pong', () => (alive = true));
      ws.on('message', () => (alive = true));
      const check = setInterval(() => {
        if (!alive) return ws.terminate();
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
      for (const ws of sockets.clients) ws.terminate();
      await closeDev();
      await new Promise((resolve) => {
        http.close(resolve);
        http.closeAllConnections();
      });
      rooms.close();
    },
  };
}
