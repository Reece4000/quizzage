// Every game on this server: starting one, finding one, and picking them up after a restart.
import { createHash, randomInt } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pickRounds } from '../game/pick.ts';
import { CODE, CODE_LETTERS, type OpenGame } from '../game/protocol.ts';
import type { Game } from '../game/types.ts';
import { madeUpName } from '../game/words.ts';
import type { Config } from './config.ts';
import type { Keeper } from './keep.ts';
import { type ReadLog, readLog, rebuild } from './log.ts';
import { loadQuestions } from './questions.ts';
import { clock, type House, Room } from './room.ts';

/** A game nobody has touched for this long stays on disk, but isn't picked up again. */
const PICK_UP_WITHIN_MS = 12 * 60 * 60 * 1000;

export const hashOf = (secret: string) => createHash('sha256').update(secret).digest('base64url');

export class Rooms {
  readonly #config: Config;
  readonly #dir: string;
  readonly #house: House;
  readonly #keeper: Keeper | undefined;
  readonly #rooms = new Map<string, Room>();
  /** Games that are being picked up right now. */
  readonly #coming = new Map<string, Promise<Room | undefined>>();

  constructor(config: Config, dir: string, house: House, keeper?: Keeper) {
    this.#config = config;
    this.#house = house;
    this.#dir = dir;
    this.#keeper = keeper;
  }

  /** What is in the log of a game that isn't open here, unless it's too old or makes no sense. */
  #read(code: string): { log: ReadLog; game: Game } | undefined {
    const path = this.path(code);
    const changed = statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (Date.now() - changed > PICK_UP_WITHIN_MS) return undefined;
    try {
      const log = readLog(path);
      const game = rebuild(log.lines);
      return Date.now() - game.at > PICK_UP_WITHIN_MS ? undefined : { log, game };
    } catch (error) {
      console.error(`Can't pick up game ${code}:`, error instanceof Error ? error.message : error);
      return undefined;
    }
  }

  async #pickUp(code: string): Promise<Room | undefined> {
    await this.#keeper?.bringBack(`${code}.jsonl`);
    const found = this.#read(code);
    if (!found) return undefined;
    const room = Room.restore(this.path(code), found.log, found.game, this.#house);
    this.#rooms.set(code, room);
    console.log(`Picked up game ${code} where it stopped`);
    return room;
  }

  /**
   * The game with this code. After a restart it's picked up from its log, but not before somebody
   * asks for it: until then the server before this one may still be adding to it.
   */
  async find(code: string): Promise<Room | undefined> {
    const room = this.#rooms.get(code);
    if (room || !CODE.test(code)) return room;
    // After a restart everyone calls at once, and the game is picked up once.
    let coming = this.#coming.get(code);
    if (!coming) {
      coming = this.#pickUp(code).finally(() => this.#coming.delete(code));
      this.#coming.set(code, coming);
    }
    return coming;
  }

  /** Draws the questions and opens a new game. Throws when there aren't enough questions. */
  create(called?: string): Room {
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
        const room = Room.create(this.path(code), event, this.#house);
        this.#rooms.set(code, room);
        return room;
      } catch (error) {
        // That code has been used before: take another.
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
  }

  path(code: string): string {
    return join(this.#dir, `${code}.jsonl`);
  }

  /** The games a quiz master could carry on with, newest first. */
  async open(): Promise<OpenGame[]> {
    await this.#keeper?.bringBackRecent(PICK_UP_WITHIN_MS);
    const games = [...this.#rooms.values()].map((room) => room.game);
    for (const file of readdirSync(this.#dir)) {
      const code = file.replace(/\.jsonl$/, '');
      const found = CODE.test(code) && !this.#rooms.has(code) && this.#read(code);
      if (found) games.push(found.game);
    }
    return games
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
