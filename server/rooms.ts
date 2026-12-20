// Every game on this server: starting one, finding one, and picking them up after a restart.
import { createHash, randomInt } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pickRounds } from '../game/pick.ts';
import { CODE, CODE_LETTERS, type OpenGame } from '../game/protocol.ts';
import { madeUpName } from '../game/words.ts';
import type { Config } from './config.ts';
import { loadQuestions } from './questions.ts';
import { clock, type House, Room } from './room.ts';

/** A game nobody has touched for this long stays on disk, but isn't picked up again. */
export const PICK_UP_WITHIN_MS = 12 * 60 * 60 * 1000;

export const hashOf = (secret: string) => createHash('sha256').update(secret).digest('base64url');

export class Rooms {
  readonly #config: Config;
  readonly #dir: string;
  readonly #house: House;
  readonly #rooms = new Map<string, Room>();

  constructor(config: Config, dir: string, house: House) {
    this.#config = config;
    this.#house = house;
    this.#dir = dir;
  }

  pickUp(): void {
    for (const file of readdirSync(this.#dir)) {
      const path = join(this.#dir, file);
      const code = file.replace(/\.jsonl$/, '');
      if (!CODE.test(code) || Date.now() - statSync(path).mtimeMs > PICK_UP_WITHIN_MS) continue;
      try {
        this.#rooms.set(code, Room.restore(path, this.#house));
        console.log(`Picked up game ${code} where it stopped`);
      } catch (error) {
        console.error(`Can't pick up game ${code}:`, error instanceof Error ? error.message : error);
      }
    }
  }

  /** Draws the questions and opens a new game. Throws when there aren't enough questions. */
  create(called?: string): string {
    const { questionsDir, settings } = this.#config;
    // Read afresh each time, so a question changed in its file is in the next game.
    const { questions, problems } = loadQuestions(questionsDir);
    for (const problem of problems) console.warn(`Question left out: ${problem}`);
    const random = () => randomInt(2 ** 32) / 2 ** 32;
    const rounds = pickRounds(questions, settings, random);
    const name = called ?? madeUpName(random);
    for (;;) {
      const letters = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]);
      const code = letters.join('');
      try {
        const stamp = { type: 'created', seq: 1, at: clock() } as const;
        const event = { ...stamp, code, name, settings, rounds };
        this.#rooms.set(code, Room.create(this.path(code), event, this.#house));
        return code;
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
        name: game.name,
        teams: game.teams.length,
        started: game.phase.name !== 'lobby',
      }));
  }

  /** How many games are going on right now. */
  inUse(): number {
    return [...this.#rooms.values()].filter((room) => room.inUse).length;
  }

  /** When something last happened in any of them. */
  lastEvent(): number {
    return Math.max(0, ...[...this.#rooms.values()].map((room) => room.game.at));
  }

  close(): void {
    for (const room of this.#rooms.values()) room.close();
  }
}
