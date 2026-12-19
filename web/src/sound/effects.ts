// Every sound effect, by name. Each is played into a desk at a time, so they can also be drawn out
// on paper and measured, which is how the tests know that none of them is silent or too loud.
import { REVEAL } from '../beats.ts';
import {
  bass,
  bell,
  brass,
  type Desk,
  hat,
  hz,
  kick,
  noise,
  pluck,
  roll,
  sleigh,
  snap,
  snare,
  timpani,
  tone,
  whoosh,
  wood,
} from './synth.ts';

/** Any run of these sounds well: no note clashes with another. */
const LADDER = [72, 74, 76, 79, 81, 84, 86, 88, 91, 93, 96];
const rung = (n: number) => LADDER[Math.min(Math.max(0, n), LADDER.length - 1)] ?? 72;

const chord = (desk: Desk, at: number, notes: number[], length: number, gain = 0.1) => {
  for (const note of notes) brass(desk, at, note, length, gain);
};

export type Effect = (desk: Desk, at: number, n?: number) => void;

export const EFFECTS = {
  // Teams ------------------------------------------------------------------------------------
  /** Sleigh bells, and a chime that climbs as the room fills up. */
  joined: (desk, at, n = 0) => {
    sleigh(desk, at);
    sleigh(desk, at + 0.11);
    bell(desk, at + 0.05, rung(n % LADDER.length), 0.22);
    bell(desk, at + 0.17, rung(n % LADDER.length) + 7, 0.18);
  },
  dropped: (desk, at) => {
    for (const [i, note] of [67, 63, 58].entries()) pluck(desk, at + i * 0.13, note, 0.3, 0.3);
  },
  back: (desk, at) => {
    for (const [i, note] of [60, 64, 67, 72].entries()) pluck(desk, at + i * 0.08, note, 0.28, 0.3);
  },

  // Getting about ----------------------------------------------------------------------------
  whoosh: (desk, at) => whoosh(desk, at, 0.9, 0.55),
  paused: (desk, at) => {
    tone(desk, { at, hz: 440, to: 55, gain: 0.25, length: 0.7, type: 'sawtooth', bright: [1800, 200] });
  },
  unpaused: (desk, at) => {
    tone(desk, { at, hz: 70, to: 520, gain: 0.2, length: 0.4, type: 'sawtooth', bright: [300, 2400] });
    bell(desk, at + 0.38, 76, 0.2);
  },

  // Rounds -----------------------------------------------------------------------------------
  /** A round opens: a roll, and the whole band. */
  opening: (desk, at) => {
    roll(desk, at, 0.4, 0.4);
    timpani(desk, at + 0.42, 36, 0.5);
    const tune: [number, number, number][] = [
      [0.42, 67, 0.16],
      [0.56, 67, 0.16],
      [0.7, 72, 0.2],
      [0.88, 76, 0.2],
    ];
    for (const [t, note, length] of tune) chord(desk, at + t, [note, note - 5], length, 0.07);
    chord(desk, at + 1.06, [60, 67, 72, 76, 79], 0.9, 0.07);
    timpani(desk, at + 1.06, 36, 0.5);
    for (const [i, note] of [84, 88, 91, 96].entries()) bell(desk, at + 1.1 + i * 0.06, note, 0.1);
  },
  /** 3, 2, 1. */
  countIn: (desk, at, left = 1) => {
    tone(desk, { at, hz: hz(69), gain: 0.3, length: 0.32, type: 'square', bright: [2600, 600] });
    timpani(desk, at, 33 + (3 - left) * 2, 0.45);
  },
  go: (desk, at) => {
    tone(desk, { at, hz: hz(81), gain: 0.3, length: 0.8, type: 'square', bright: [4200, 900] });
    chord(desk, at, [57, 64, 69, 73, 76], 0.7, 0.07);
    timpani(desk, at, 33, 0.6);
    whoosh(desk, at, 0.6, 0.45);
  },

  // Jokers and questions ---------------------------------------------------------------------
  /** Cards dealt onto a table. */
  deal: (desk, at) => {
    for (let i = 0; i < 4; i++) {
      const pan = i / 2 - 0.75;
      noise(desk, { at: at + i * 0.11, from: 5200, to: 1600, q: 0.8, gain: 0.4, length: 0.09, pan });
      pluck(desk, at + i * 0.11 + 0.03, 52 + i * 3, 0.2, 0.18);
    }
  },
  ready: (desk, at) => {
    noise(desk, { at, from: 3600, to: 1500, q: 1.2, gain: 0.5, length: 0.07 });
    wood(desk, at + 0.02, 900, 0.36);
  },
  /** The question is here: everybody look up. */
  ask: (desk, at) => {
    whoosh(desk, at, 0.45, 0.4);
    bell(desk, at + 0.22, 69, 0.28, 1.2);
    bell(desk, at + 0.34, 76, 0.28, 1.6);
    // The four answers land one after another.
    for (let i = 0; i < 4; i++) {
      tone(desk, {
        at: at + 0.5 + i * 0.09, hz: 320 + i * 70, to: 620 + i * 110,
        gain: 0.2, length: 0.08, pan: i % 2 ? 0.4 : -0.4,
      });
    }
  },
  /** An answer is in. Each is a step higher, so the room hears them pile up. */
  locked: (desk, at, n = 0) => {
    wood(desk, at, 1100, 0.2);
    bell(desk, at + 0.02, rung(n) - 12, 0.24, 0.7);
  },
  /** The last seconds: a heart that beats, and a clock that climbs. */
  tick: (desk, at, left = 5) => {
    const up = 5 - left;
    wood(desk, at, 1200 + up * 160, 0.35);
    wood(desk, at + 0.5, 900 + up * 120, 0.2);
    kick(desk, at, 0.45 + up * 0.06);
    kick(desk, at + 0.16, 0.3);
    if (left <= 3) {
      tone(desk, { at, hz: hz(69 + up), gain: 0.14, length: 0.22, type: 'square', bright: [2000, 500] });
    }
  },

  // The answer -------------------------------------------------------------------------------
  /** One wrong answer falls away. */
  wrong: (desk, at, n = 0) => {
    tone(desk, { at, hz: 260 - n * 40, to: 70, gain: 0.4, length: 0.16 });
    noise(desk, { at, from: 700, type: 'lowpass', gain: 0.25, length: 0.09 });
  },
  /** Ta-da! */
  tada: (desk, at) => {
    chord(desk, at - 0.14, [60, 64, 67], 0.12, 0.06);
    chord(desk, at, [60, 64, 67, 72, 76], 0.75, 0.065);
    timpani(desk, at, 36, 0.5);
    noise(desk, { at, from: 6000, type: 'highpass', gain: 0.14, length: 0.9, echo: 0.3 });
    for (const [i, note] of [84, 88, 91, 96, 100].entries()) {
      bell(desk, at + 0.04 + i * 0.05, note, 0.11, 1);
    }
  },
  /** Nobody got it: the sad trombone. */
  nobody: (desk, at) => {
    for (const [i, note] of [58, 57, 56].entries()) {
      brass(desk, at + i * 0.26, note, 0.24, 0.13);
    }
    const last = { at: at + 0.78, hz: hz(55), to: hz(51), length: 0.8, attack: 0.04 } as const;
    for (const detune of [-8, 8]) {
      tone(desk, { ...last, detune, gain: 0.13, type: 'sawtooth', bright: [1500, 300], echo: 0.3 });
    }
  },
  /** Points going on. */
  scores: (desk, at) => {
    for (let i = 0; i < 9; i++) bell(desk, at + i * 0.055, 79 + i, 0.07 + i * 0.008, 0.25);
  },

  // Jokers unmasked --------------------------------------------------------------------------
  fifty: (desk, at) => {
    snap(desk, at, 0.45);
    for (const [i, pitch] of [900, 600].entries()) {
      const down = { at: at + 0.05 + i * 0.1, hz: pitch, to: pitch / 3 };
      tone(desk, { ...down, gain: 0.25, length: 0.1 });
    }
  },
  double: (desk, at) => {
    for (const [i, note] of [64, 67, 71, 76].entries()) pluck(desk, at + i * 0.05, note, 0.28, 0.2);
    bell(desk, at + 0.2, 88, 0.22, 0.9);
  },
  /** On tiptoe, and then a snatch. */
  thief: (desk, at) => {
    for (const [i, note] of [45, 48, 51].entries()) pluck(desk, at + i * 0.08, note, 0.42, 0.14);
    whoosh(desk, at + 0.2, 0.28, 0.5, false);
  },
  block: (desk, at) => {
    kick(desk, at, 0.75);
    for (const pitch of [180, 273, 419]) {
      tone(desk, { at, hz: pitch, gain: 0.16, length: 0.5, type: 'square', bright: [2400, 300] });
    }
  },

  // Winners ----------------------------------------------------------------------------------
  /** A team has finished a speed round. */
  finished: (desk, at, n = 0) => {
    for (const [i, step] of [0, 4, 7, 12].entries()) {
      bell(desk, at + i * 0.07, 84 - Math.min(n, 6) * 2 + step, 0.2, 0.8);
    }
    sleigh(desk, at, 0.07);
  },
  roundWon: (desk, at) => {
    const bars: [number, number[], number][] = [
      [0, [60, 64, 67], 0.16],
      [0.18, [60, 64, 67], 0.16],
      [0.36, [65, 69, 72], 0.3],
      [0.7, [67, 71, 74], 0.22],
      [0.94, [60, 67, 72, 76], 1],
    ];
    for (const [t, notes, length] of bars) chord(desk, at + t, notes, length, 0.065);
    for (const t of [0, 0.36, 0.94]) timpani(desk, at + t, 36, 0.4);
    for (let i = 0; i < 6; i++) sleigh(desk, at + 0.94 + i * 0.12, 0.05);
  },
  drumroll: (desk, at, seconds = 2) => roll(desk, at, seconds, 0.7),
  /** Third and second step up. */
  step: (desk, at, place = 3) => {
    const root = place === 3 ? 55 : 60;
    timpani(desk, at, root - 24, 0.55);
    chord(desk, at, [root, root + 4, root + 7, root + 12], 0.6, 0.06);
  },
  /** The winner of it all. */
  champion: (desk, at) => {
    timpani(desk, at, 36, 0.6);
    noise(desk, { at, from: 5000, type: 'highpass', gain: 0.2, length: 1.6, echo: 0.4 });
    const bars: [number, number[], number][] = [
      [0, [60, 64, 67, 72], 0.28],
      [0.3, [60, 64, 67, 72], 0.14],
      [0.46, [60, 64, 67, 72], 0.14],
      [0.62, [65, 69, 72, 77], 0.36],
      [1, [67, 71, 74, 79], 0.36],
      [1.38, [60, 67, 72, 76, 84], 1.5],
    ];
    for (const [t, notes, length] of bars) chord(desk, at + t, notes, length, 0.06);
    for (const t of [0.62, 1, 1.38]) timpani(desk, at + t, 36, 0.5);
    for (let i = 0; i < 12; i++) bell(desk, at + 1.4 + i * 0.06, 84 + ((i * 5) % 17), 0.08, 1);
  },
  /** What you hear when you turn the sound on. */
  hello: (desk, at) => {
    for (let i = 0; i < 3; i++) hat(desk, at + i * 0.08, 0.1);
    snare(desk, at + 0.24, 0.2);
    bass(desk, at, 48, 0.25, 0.2);
    bell(desk, at + 0.24, 84, 0.2, 0.8);
  },
} satisfies Record<string, Effect>;

export type EffectName = keyof typeof EFFECTS;

/** The whole reveal, in step with the pictures. */
export function revealSounds(
  play: (name: EffectName, after: number, n?: number) => void,
  right: number,
  jokers: EffectName[],
) {
  for (const [i, after] of REVEAL.wrong.entries()) play('wrong', after, i);
  play(right > 0 ? 'tada' : 'nobody', REVEAL.right);
  for (const [i, joker] of jokers.entries()) play(joker, REVEAL.jokers + i * REVEAL.eachJoker);
}
