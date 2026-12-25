// Starts the real server as its own process, the way npm start does, on a free port and with a
// scratch folder for its games.
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

export const KEY = 'key-for-tests';

/** Questions of our own, so that a change to the real ones can't break a test. */
export const QUESTIONS = resolve(process.env.QUESTIONS ?? join(root, 'tests/fixtures/questions'));

async function freePort(): Promise<number> {
  const server = createServer().listen(0);
  await once(server, 'listening');
  const address = server.address();
  server.close();
  if (address === null || typeof address === 'string') throw new Error('No port');
  return address.port;
}

export interface Launched {
  url: string;
  logOf: (code: string) => string;
  /** Pulls the plug, with no chance to tidy up. */
  kill: () => Promise<void>;
  /** Starts it again on the same port, with the same folder. */
  start: () => Promise<void>;
  /** Stops it and throws its folder away. */
  finish: () => Promise<void>;
}

/** `more`: other settings from .env.example, such as those for Google. */
export async function launch(
  settings: object = {},
  more: Record<string, string> = {},
): Promise<Launched> {
  const port = await freePort();
  const data = mkdtempSync(join(tmpdir(), 'quizzage-'));
  const url = `http://localhost:${port}`;
  let child: ChildProcess | undefined;

  const start = async () => {
    child = spawn(process.execPath, ['server/main.ts'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'inherit'],
      env: {
        PATH: process.env.PATH,
        PORT: `${port}`,
        QUIZZAGE_HOST_KEY: KEY,
        QUIZZAGE_URL: url,
        QUIZZAGE_DATA: data,
        QUIZZAGE_QUESTIONS: QUESTIONS,
        QUIZZAGE_SETTINGS: JSON.stringify(settings),
        ...more,
      },
    });
    const { stdout } = child;
    if (!stdout) throw new Error('No output to read');
    for await (const text of stdout.iterator({ destroyOnReturn: false })) {
      if (String(text).includes('is running')) {
        stdout.resume();
        return;
      }
    }
    throw new Error('The server did not start');
  };
  const stop = async (signal: NodeJS.Signals) => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const gone = once(child, 'exit');
    child.kill(signal);
    await gone;
  };
  await start();
  return {
    url,
    logOf: (code) => join(data, 'games', `${code}.jsonl`),
    kill: () => stop('SIGKILL'),
    start,
    finish: async () => {
      await stop('SIGTERM');
      rmSync(data, { recursive: true, force: true });
    },
  };
}
