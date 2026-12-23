// A small game driver for the rules tests: events go in by name, the clock is ours.
import assert from 'node:assert/strict';
import { createGame, questionAt, step, type Step } from '../../game/engine.ts';
import { type BankQuestion, pickRounds } from '../../game/pick.ts';
import type { Random } from '../../game/random.ts';
import {
  DEFAULT_SETTINGS,
  type RoundPlan,
  type Scoring,
  type Settings,
  withMediaRounds,
} from '../../game/settings.ts';
import {
  type CreatedEvent,
  type EventBody,
  type Game,
  type GameEvent,
  type Joker,
  MEDIA,
  type Phase,
  type Question,
  questionKey,
} from '../../game/types.ts';

/** A seeded generator (mulberry32), so a test that fails fails again. */
export function seeded(seed: number): Random {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function bank(perLevel = 30, categories = ['carols', 'films', 'food', 'snow']) {
  const out: BankQuestion[] = [];
  for (const difficulty of [1, 2, 3, 4, 5]) {
    for (let i = 0; i < perLevel; i++) {
      const category = categories[i % categories.length] ?? 'carols';
      const id = `${category}-${difficulty}-${i}`;
      out.push({
        id,
        category,
        difficulty,
        question: `Question ${id}?`,
        correct: `${id} yes`,
        wrong: [`${id} no 1`, `${id} no 2`, `${id} no 3`],
        fact: `Fact about ${id}.`,
      });
    }
  }
  return out;
}

/** Every right answer 10, whatever the order. The tests say so themselves, whatever the defaults. */
export const FLAT: Scoring = { right: [], rightAfter: 10, wrong: 0 };
/** Quicker is better, and wrong costs 5. */
export const ORDERED: Scoring = { right: [10, 8, 6], rightAfter: 5, wrong: -5 };
/** The quickest right team takes it all. */
export const ALL_TO_FIRST: Scoring = { right: [30], rightAfter: 0, wrong: 0 };

export const rounds = (scoring: Scoring): RoundPlan[] => [
  { kind: 'round', name: 'Round', scoring },
  { kind: 'speed', name: 'Speed', jokers: [5, 4, 3, 2, 1] },
  { kind: 'round', name: 'Round', scoring },
  { kind: 'speed', name: 'Speed', jokers: [5, 4, 3, 2, 1] },
  { kind: 'round', name: 'Round', scoring },
];

export const hand = (fifty: number, double: number, thief: number, block: number) => ({
  fifty,
  double,
  thief,
  block,
});

/** A bank with this many pictures and as many clips in it too, over all the difficulties. */
export const bankWithMedia = (each = 15): BankQuestion[] => [
  ...bank(),
  ...bank(Math.ceil(each / 5), ['pictures'])
    .slice(0, each)
    .map((q) => ({ ...q, picture: `${q.id}-file.jpg`, credit: `Maker of ${q.id}, CC BY 4.0` })),
  ...bank(Math.ceil(each / 5), ['clips'])
    .slice(0, each)
    .map((q) => ({ ...q, music: `${q.id}-file.mp3`, credit: `Maker of ${q.id}, CC BY 4.0` })),
];

/** The settings of a game with a picture round and a music round. */
export const allRounds = (settings: Partial<Settings> = {}): Settings =>
  withMediaRounds({ ...DEFAULT_SETTINGS, rounds: rounds(FLAT), ...settings }, MEDIA);

export class Table {
  game: Game;
  at = 1_000_000;
  log: (GameEvent | CreatedEvent)[] = [];

  constructor(settings: Partial<Settings> = {}, seed = 1) {
    const all = { ...DEFAULT_SETTINGS, rounds: rounds(FLAT), ...settings };
    const created: CreatedEvent = {
      type: 'created',
      seq: 1,
      at: this.at,
      code: 'TEST',
      settings: all,
      rounds: pickRounds(bankWithMedia(), all, seeded(seed)),
    };
    this.log.push(created);
    this.game = createGame(created);
  }

  send(body: EventBody): Step {
    const event = { ...body, seq: this.game.seq + 1, at: this.at } as GameEvent;
    const result = step(this.game, event);
    if (result.record) this.log.push(event);
    else assert.equal(result.game, this.game, 'an event that is not recorded changes nothing');
    this.game = result.game;
    return result;
  }

  wait(ms: number) {
    this.at += ms;
    return this;
  }

  /** In these tests a team's id and name are the same: a, b, c. */
  join(...teams: string[]) {
    for (const team of teams) {
      this.send({ type: 'joined', team, name: team, people: 2, tokenHash: `hash of ${team}` });
    }
    return this;
  }

  next() {
    return this.send({ type: 'next', step: this.game.step });
  }

  timeUp() {
    const { phase } = this.game;
    assert.ok('deadline' in phase, `${phase.name} has a clock`);
    this.at = Math.max(this.at, phase.deadline);
    return this.send({ type: 'timeup', step: this.game.step });
  }

  /** Moves on until the game is in this phase. */
  to(name: Phase['name']) {
    for (let i = 0; this.game.phase.name !== name; i++) {
      assert.ok(i < 500, `never got to ${name}`);
      this.next();
    }
    return this;
  }

  phase<N extends Phase['name']>(name: N): Extract<Phase, { name: N }> {
    assert.equal(this.game.phase.name, name);
    return this.game.phase as Extract<Phase, { name: N }>;
  }

  /** The question a team is on, as the server knows it. */
  question(team: string): Question & { q: string } {
    const { phase } = this.game;
    assert.ok('round' in phase);
    let index = 'index' in phase ? phase.index : 0;
    if (phase.name === 'speed') index = phase.runs[team]?.index ?? 0;
    const question = questionAt(this.game, phase.round, index);
    return { ...question, q: questionKey(phase.round, index) };
  }

  private taps = 0;

  tap(team: string, choice: number, options: { q?: string; tap?: string } = {}) {
    this.taps += 1;
    const { q = this.question(team).q, tap = `tap${this.taps}` } = options;
    return this.send({ type: 'answer', team, q, choice, tap }).outcome;
  }

  right(team: string) {
    return this.tap(team, this.question(team).correct);
  }

  wrong(team: string) {
    return this.tap(team, (this.question(team).correct + 1) % 4);
  }

  joker(team: string, joker: Joker, target?: string) {
    const { q } = this.question(team);
    const body = { type: 'joker', team, q, joker } as const;
    return this.send(target === undefined ? body : { ...body, target }).outcome;
  }

  /** Each of them has nothing more to do on this screen. */
  ready(...teams: string[]) {
    const { step: now } = this.game;
    return teams.map((team) => this.send({ type: 'ready', team, step: now }).outcome);
  }

  hand(team: string) {
    return this.game.teams.find(({ id }) => id === team)?.jokers;
  }

  scores() {
    return this.game.teams.map((team) => team.score);
  }

  gains() {
    const { results } = this.phase('reveal');
    return this.game.teams.map((team) => results[team.id]?.gained);
  }
}
