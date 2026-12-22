// Every game on this server: starting one, finding one, and picking them up after a restart.
import { createHash, randomInt } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { hasRound, makesAGame, pickRounds, questionsIn } from '../game/pick.ts';
import {
  CODE,
  CODE_LETTERS,
  type NewGame,
  type OfferedSet,
  type OpenGame,
} from '../game/protocol.ts';
import { EVERYTHING } from '../game/sets.ts';
import { withMediaRounds } from '../game/settings.ts';
import { type Game, MEDIA } from '../game/types.ts';
import { madeUpName } from '../game/words.ts';
import type { Config } from './config.ts';
import type { Keeper } from './keep.ts';
import { type ReadLog, readLog, rebuild } from './log.ts';
import { type Bank, loadQuestions } from './questions.ts';
import { clock, type House, Room } from './room.ts';

/** A game nobody has touched for this long stays on disk, but isn't picked up again. */
const PICK_UP_WITHIN_MS = 12 * 60 * 60 * 1000;

/** The set was in the file when the page was opened, and isn't any more. */
export class NoSuchSet extends Error {}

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

  /** Read afresh each time, so a question or a set changed in its file is in the next game. */
  #bank(): Bank {
    const bank = loadQuestions(this.#config.questionsDir);
    for (const problem of bank.problems) console.warn(`Left out: ${problem}`);
    return bank;
  }

  /** The sets a new game can be made from. */
  sets(): OfferedSet[] {
    const { settings } = this.#config;
    const { questions, sets } = this.#bank();
    return sets.map((set) => {
      const { id, name, emoji } = set;
      const own = questionsIn(questions, set);
      const extras = MEDIA.filter((kind) => hasRound(own, kind, settings));
      return { id, name, emoji, enough: makesAGame(own, settings), extras };
    });
  }

  /** Draws the questions and opens a new game. Throws when it can't be made from that set. */
  create(asked: NewGame = {}): Room {
    const { questions, sets } = this.#bank();
    const chosen = sets.find(({ id }) => id === (asked.set ?? EVERYTHING.id));
    if (!chosen) throw new NoSuchSet(`There is no set called ${asked.set}`);
    const settings = withMediaRounds(
      this.#config.settings,
      MEDIA.filter((kind) => asked[kind]),
    );
    const random = () => randomInt(2 ** 32) / 2 ** 32;
    const rounds = pickRounds(questionsIn(questions, chosen), settings, random);
    const name = asked.name ?? madeUpName(random);
    const { categories: _, ...set } = chosen;
    for (;;) {
      const letters = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]);
      const code = letters.join('');
      try {
        const stamp = { type: 'created', seq: 1, at: clock() } as const;
        const event = {
          ...stamp,
          code,
          name,
          ...(set.id !== EVERYTHING.id && { set }),
          settings,
          rounds,
        };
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
