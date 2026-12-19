// Every game on this server: starting one, finding one, and picking them up after a restart.
import { createHash, randomInt } from 'node:crypto';
import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pickRounds } from '../game/pick.ts';
import { CODE, CODE_LETTERS, type OpenGame } from '../game/protocol.ts';
import type { Config } from './config.ts';
import { loadQuestions } from './questions.ts';
import { clock, Room } from './room.ts';

/** A game nobody has touched for this long stays on disk, but isn't picked up again. */
const PICK_UP_WITHIN_MS = 12 * 60 * 60 * 1000;

export const hashOf = (secret: string) => createHash('sha256').update(secret).digest('base64url');

export class Rooms {
  readonly #config: Config;
  readonly #dir: string;
  readonly #joinUrl: (code: string) => string;
  readonly #rooms = new Map<string, Room>();

  constructor(config: Config, joinUrl: (code: string) => string) {
    this.#config = config;
    this.#joinUrl = joinUrl;
    this.#dir = join(config.dataDir, 'games');
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
  }

  pickUp(): void {
    for (const file of readdirSync(this.#dir)) {
      const path = join(this.#dir, file);
      const code = file.replace(/\.jsonl$/, '');
      if (!CODE.test(code) || Date.now() - statSync(path).mtimeMs > PICK_UP_WITHIN_MS) continue;
      try {
        this.#rooms.set(code, Room.restore(path, this.#joinUrl));
        console.log(`Picked up game ${code} where it stopped`);
      } catch (error) {
        console.error(`Can't pick up game ${code}:`, error instanceof Error ? error.message : error);
      }
    }
  }

  /** Draws the questions and opens a new game. Throws when there aren't enough questions. */
  create(): string {
    const { questionsDir, settings } = this.#config;
    // Read afresh each time, so a question changed in its file is in the next game.
    const { questions, problems } = loadQuestions(questionsDir);
    for (const problem of problems) console.warn(`Question left out: ${problem}`);
    const random = () => randomInt(2 ** 32) / 2 ** 32;
    const rounds = pickRounds(questions, settings, random);
    for (;;) {
      const code = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]);
      const name = code.join('');
      try {
        const event = { type: 'created', seq: 1, at: clock(), code: name, settings, rounds } as const;
        this.#rooms.set(name, Room.create(this.path(name), event, this.#joinUrl));
        return name;
      } catch (error) {
        // That code has been used before: take another.
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
  }

  path(code: string): string {
    return join(this.#dir, `${code}.jsonl`);
  }

  get(code: string): Room | undefined {
    return this.#rooms.get(code);
  }

  /** The games a quiz master could carry on with, newest first. */
  open(): OpenGame[] {
    return [...this.#rooms.values()]
      .map((room) => room.game)
      .filter((game) => game.phase.name !== 'final')
      .toSorted((a, b) => b.createdAt - a.createdAt)
      .map((game) => ({
        code: game.code,
        teams: game.teams.length,
        started: game.phase.name !== 'lobby',
      }));
  }

  close(): void {
    for (const room of this.#rooms.values()) room.close();
  }
}
