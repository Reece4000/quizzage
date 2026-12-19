// The append-only log of one game: one line of JSON per event, in data/games/<code>.jsonl.
// An event is on disk before anyone hears about it, so a game can always be rebuilt from its log.
import { closeSync, fsync, ftruncateSync, openSync, readFileSync, writeSync } from 'node:fs';
import { createGame, step } from '../game/engine.ts';
import type { CreatedEvent, Game, GameEvent } from '../game/types.ts';

/** `outcome` is there for people to read. Rebuilding works it out again, and checks it. */
export type LogLine = (GameEvent | CreatedEvent) & { outcome: string };

export class GameLog {
  #fd: number;
  #length: number;
  #syncing = false;

  private constructor(fd: number, length: number) {
    this.#fd = fd;
    this.#length = length;
  }

  /** Throws if there is already a game with this name. */
  static create(path: string): GameLog {
    return new GameLog(openSync(path, 'ax', 0o600), 0);
  }

  static open(path: string, length: number): GameLog {
    const fd = openSync(path, 'a');
    // Cuts off a last line that a crash left half written.
    ftruncateSync(fd, length);
    return new GameLog(fd, length);
  }

  append(line: LogLine): void {
    const bytes = Buffer.from(`${JSON.stringify(line)}\n`);
    try {
      let written = 0;
      while (written < bytes.length) written += writeSync(this.#fd, bytes, written);
      this.#length += bytes.length;
    } catch (error) {
      ftruncateSync(this.#fd, this.#length);
      throw error;
    }
  }

  /**
   * A line already survives this program crashing. This makes it survive the computer crashing too,
   * which takes the disk some milliseconds, so it happens on the side and between questions.
   */
  sync(): void {
    if (this.#syncing) return;
    this.#syncing = true;
    fsync(this.#fd, () => {
      this.#syncing = false;
    });
  }

  close(): void {
    closeSync(this.#fd);
  }
}

export interface ReadLog {
  lines: LogLine[];
  /** How many bytes of the file are whole lines. */
  length: number;
}

export function readLog(path: string): ReadLog {
  const bytes = readFileSync(path);
  const length = bytes.lastIndexOf('\n') + 1;
  const lines = bytes.toString('utf8', 0, length).split('\n').filter(Boolean);
  return { lines: lines.map((line) => JSON.parse(line) as LogLine), length };
}

/** Plays the events through the rules again. Throws if they don't give what they gave before. */
export function rebuild(lines: LogLine[]): Game {
  const [first, ...rest] = lines;
  if (first?.type !== 'created') throw new Error('it does not begin with a new game');
  let game = createGame(first);
  for (const line of rest) {
    if (line.type === 'created') throw new Error('it holds two games');
    if (line.seq !== game.seq + 1) throw new Error(`event ${game.seq + 1} is missing`);
    const result = step(game, line);
    if (!result.record || result.outcome !== line.outcome) {
      throw new Error(`event ${line.seq} gave "${line.outcome}" and now gives "${result.outcome}"`);
    }
    ({ game } = result);
  }
  return game;
}
