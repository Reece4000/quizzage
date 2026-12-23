// The music under the game. The tunes are old carols that belong to everyone (Carol of the Bells is
// the newest, by Mykola Leontovych, who died in 1921), and two little loops of our own.
import { bass, bell, type Desk, hat, kick, pluck, sleigh, snap, timpani, wood } from './synth.ts';

interface Note {
  /** In beats from the start. */
  beat: number;
  play: (desk: Desk, at: number) => void;
}

export interface Tune {
  bpm: number;
  /** How long it is, in beats, before it comes round again. */
  beats: number;
  notes: Note[];
}

type Line = [note: number | null, beats: number][];

function write(bpm: number, beats: number, ...parts: Note[][]): Tune {
  return { bpm, beats, notes: parts.flat().toSorted((a, b) => a.beat - b.beat) };
}

const tuneOf = (line: Line, play: (desk: Desk, at: number, note: number, beats: number) => void) => {
  let beat = 0;
  return line.flatMap(([note, beats]): Note[] => {
    const from = beat;
    beat += beats;
    return note === null ? [] : [{ beat: from, play: (desk, at) => play(desk, at, note, beats) }];
  });
};

const every = (
  gap: number,
  beats: number,
  play: (desk: Desk, at: number, i: number) => void,
  from = 0,
): Note[] =>
  Array.from({ length: Math.ceil((beats - from) / gap) }, (_, i) => ({
    beat: from + i * gap,
    play: (desk: Desk, at: number) => play(desk, at, i),
  }));

// Chords, as their bass note and whether they are minor.
const C = [48, 52, 55];
const D = [50, 54, 57];
const Em = [52, 55, 59];
const F = [53, 57, 60];
const G = [43, 47, 50];
const A = [45, 49, 52];
const B = [47, 51, 54];

/** Oom-pah: the bass, then the rest of the chord. One chord for each `per` beats. */
const oompah = (chords: number[][], per: number, pahs: number[]): Note[] =>
  chords.flatMap(([root = 48, third = 52, fifth = 55], i) => [
    { beat: i * per, play: (desk: Desk, at: number) => bass(desk, at, root, 0.17, 0.35) },
    ...pahs.map((pah) => ({
      beat: i * per + pah,
      play: (desk: Desk, at: number) => {
        pluck(desk, at, third + 12, 0.07, 0.2);
        pluck(desk, at, fifth + 12, 0.07, 0.2);
      },
    })),
  ]);

const onBells = (desk: Desk, at: number, note: number, beats: number) =>
  bell(desk, at, note, 0.13, 0.5 + beats * 0.5);

// prettier-ignore
const JINGLE: Line = [
  [76, 1], [76, 1], [76, 2], [76, 1], [76, 1], [76, 2],
  [76, 1], [79, 1], [72, 1.5], [74, 0.5], [76, 4],
  [77, 1], [77, 1], [77, 1.5], [77, 0.5], [77, 1], [76, 1], [76, 1], [76, 0.5], [76, 0.5],
  [76, 1], [74, 1], [74, 1], [76, 1], [74, 2], [79, 2],
  [76, 1], [76, 1], [76, 2], [76, 1], [76, 1], [76, 2],
  [76, 1], [79, 1], [72, 1.5], [74, 0.5], [76, 4],
  [77, 1], [77, 1], [77, 1.5], [77, 0.5], [77, 1], [76, 1], [76, 1], [76, 0.5], [76, 0.5],
  [79, 1], [79, 1], [77, 1], [74, 1], [72, 4],
];

// prettier-ignore
const HALLS: Line = [
  [79, 1.5], [77, 0.5], [76, 1], [74, 1], [72, 1], [74, 1], [76, 1], [72, 1],
  [74, 0.5], [76, 0.5], [77, 0.5], [74, 0.5], [76, 1.5], [74, 0.5], [72, 1], [71, 1], [72, 2],
  [79, 1.5], [77, 0.5], [76, 1], [74, 1], [72, 1], [74, 1], [76, 1], [72, 1],
  [74, 0.5], [76, 0.5], [77, 0.5], [74, 0.5], [76, 1.5], [74, 0.5], [72, 1], [71, 1], [72, 2],
  [74, 1.5], [76, 0.5], [77, 1], [74, 1], [76, 1.5], [77, 0.5], [79, 1], [74, 1],
  [76, 0.5], [78, 0.5], [79, 1], [81, 0.5], [83, 0.5], [84, 1], [83, 1], [81, 1], [79, 2],
  [79, 1.5], [77, 0.5], [76, 1], [74, 1], [72, 1], [74, 1], [76, 1], [72, 1],
  [81, 0.5], [81, 0.5], [81, 0.5], [81, 0.5], [79, 1.5], [77, 0.5], [76, 1], [74, 1], [72, 2],
];

// Three beats in a bar. It begins on the last beat of the bar before.
// prettier-ignore
const WISH: Line = [
  [79, 1], [79, 0.5], [81, 0.5], [79, 0.5], [78, 0.5], [76, 1], [76, 1], [76, 1],
  [81, 1], [81, 0.5], [83, 0.5], [81, 0.5], [79, 0.5], [78, 1], [74, 1], [74, 1],
  [83, 1], [83, 0.5], [84, 0.5], [83, 0.5], [81, 0.5], [79, 1], [76, 1], [74, 0.5], [74, 0.5],
  [76, 1], [81, 1], [78, 1], [79, 2], [74, 1],
  [79, 1], [79, 1], [79, 1], [78, 2], [78, 1], [79, 1], [78, 1], [76, 1], [74, 2], [81, 1],
  [83, 1], [81, 1], [79, 1], [86, 1], [74, 1], [74, 0.5], [74, 0.5],
  [76, 1], [81, 1], [78, 1], [79, 2], [74, 1],
];

// prettier-ignore
const CAROL = (top: number): Line => [[top, 1], [top - 1, 0.5], [top, 0.5], [top - 3, 1]];
const carolBars = (count: number, top: number) => Array.from({ length: count }, () => CAROL(top)).flat();
const CAROL_BASS = [43, 41, 39, 38];

export const TUNES = {
  jingle: write(
    176,
    64,
    tuneOf(JINGLE, onBells),
    oompah([C, C, C, C, F, C, D, G, C, C, C, C, F, C, G, C], 4, [1, 3]),
    every(1, 64, (desk, at) => sleigh(desk, at, 0.022)),
  ),
  halls: write(
    150,
    64,
    tuneOf(HALLS, onBells),
    // prettier-ignore
    oompah([
      C, C, C, C, G, C, G, C, C, C, C, C, G, C, G, C,
      G, G, C, G, C, D, G, G, C, C, C, C, F, C, G, C,
    ], 2, [1]),
    every(2, 64, (desk, at) => sleigh(desk, at, 0.022), 1),
  ),
  wish: write(
    168,
    48,
    tuneOf(WISH, onBells),
    oompah([G, C, A, D, B, Em, D, G, G, D, Em, D, G, G, D, G], 3, [1, 2]),
    every(3, 48, (desk, at) => {
      kick(desk, at, 0.14);
      sleigh(desk, at, 0.03);
    }),
    every(1, 48, (desk, at) => sleigh(desk, at, 0.015)),
  ),
  /** The race: it goes round and round, and drives on. */
  carol: write(
    186,
    48,
    tuneOf(carolBars(16, 70), (desk, at, note) => bell(desk, at, note, 0.14, 0.5, -0.3)),
    // The second time through, others join in above.
    tuneOf([[null, 24], ...carolBars(8, 82)], (desk, at, note) =>
      bell(desk, at, note, 0.07, 0.5, 0.3),
    ),
    every(3, 48, (desk, at, i) => {
      bass(desk, at, CAROL_BASS[i % 4] ?? 43, 0.24, 0.8);
      kick(desk, at, 0.3);
    }),
    every(1, 48, (desk, at, i) => hat(desk, at, i % 3 === 0 ? 0.05 : 0.025)),
    every(12, 48, (desk, at) => timpani(desk, at, 43, 0.2)),
  ),
  /** Choosing a joker, on tiptoe. */
  sneaky: write(
    116,
    16,
    // prettier-ignore
    tuneOf([
      [57, 1], [null, 0.5], [60, 0.5], [62, 1], [63, 0.5], [64, 0.5], [null, 1], [64, 0.5],
      [63, 0.5], [62, 1], [60, 1], [57, 1], [null, 0.5], [57, 0.5], [55, 1], [56, 1],
      [57, 1], [null, 0.5], [60, 0.5], [62, 1], [63, 0.5], [64, 0.5],
    ], (desk, at, note) => pluck(desk, at, note, 0.24, 0.22)),
    every(2, 16, (desk, at) => snap(desk, at, 0.1), 1),
    every(0.5, 16, (desk, at, i) => hat(desk, at, i % 2 ? 0.012 : 0.02)),
  ),
  /** Thinking time: a clock, and something under it. */
  suspense: write(
    104,
    32,
    every(1, 32, (desk, at, i) => wood(desk, at, i % 2 ? 620 : 820, 0.07)),
    every(0.5, 32, (desk, at, i) => {
      const root = [57, 53, 50, 52][Math.floor(i / 16)] ?? 57;
      bass(desk, at, root, i % 4 === 0 ? 0.16 : 0.08, 0.22);
    }),
    every(1, 32, (desk, at, i) => {
      const root = [69, 65, 62, 64][Math.floor(i / 8)] ?? 69;
      const step = [0, 7, 12, 7][i % 4] ?? 0;
      pluck(desk, at, root + step, 0.055, 0.5);
    }),
  ),
} satisfies Record<string, Tune>;

export type TuneName = keyof typeof TUNES;

const AHEAD = 0.4;

/** Plays tunes one after another, for ever, a moment ahead of what is heard. */
export class Player {
  readonly #desk: Desk;
  readonly #out: GainNode;
  readonly #timer: ReturnType<typeof setInterval>;
  #next: number;
  #tune = 0;
  #note = 0;
  readonly #tunes: Tune[];
  /** 1 is as written. */
  pace = 1;

  constructor(desk: Desk, names: TuneName[], at: number) {
    const { ctx } = desk;
    this.#out = ctx.createGain();
    this.#out.connect(desk.dry);
    // Music keeps out of the hall, so that the effects stand in front of it.
    this.#desk = { ctx, dry: this.#out, hall: this.#out };
    this.#tunes = names.map((name) => TUNES[name]);
    this.#next = at;
    this.#timer = setInterval(() => this.#schedule(), 100);
    this.#schedule();
  }

  #schedule(): void {
    const { currentTime } = this.#desk.ctx;
    // The computer was asleep, or busy: carry on from now, and don't play it all at once.
    if (this.#next < currentTime - 0.2) this.#next = currentTime;
    while (this.#next < currentTime + AHEAD) {
      const tune = this.#tunes[this.#tune];
      if (!tune) return;
      const note = tune.notes[this.#note];
      note?.play(this.#desk, Math.max(this.#next, currentTime));
      this.#note += 1;
      const after = tune.notes[this.#note];
      const beats = (after?.beat ?? tune.beats) - (note?.beat ?? 0);
      this.#next += (beats * 60) / (tune.bpm * this.pace);
      if (!after) {
        this.#note = 0;
        this.#tune = (this.#tune + 1) % this.#tunes.length;
      }
    }
  }

  stop(seconds = 0.3): void {
    clearInterval(this.#timer);
    const { currentTime } = this.#desk.ctx;
    this.#out.gain.setTargetAtTime(0, currentTime, seconds / 3);
    setTimeout(() => this.#out.disconnect(), seconds * 1000 + 400);
  }
}
