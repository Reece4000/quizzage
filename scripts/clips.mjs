// The tunes of our own clips, for make-clips.mjs. Every one is old enough to belong to everyone.
//
// A tune is written as notes and how many beats each lasts: G4 1.5 is a G for a beat and a half. A
// dash is a rest. A chord is a name and its beats: C, Em, D7.

const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function noteOf(name) {
  const [, letter, sign, octave] = /^([A-G])([#b]?)(\d)$/.exec(name) ?? [];
  if (!letter) throw new Error(`"${name}" is not a note`);
  return 12 * (Number(octave) + 1) + STEPS[letter] + { '#': 1, b: -1, '': 0 }[sign];
}

/** From C3 up to B3 at the bottom, so that nothing booms. */
export function chordOf(name) {
  const [, letter, sign, kind] = /^([A-G])([#b]?)(m?)$/.exec(name) ?? [];
  if (!letter) throw new Error(`"${name}" is not a chord`);
  const root = noteOf(`${letter}${sign}3`);
  return [root, root + 7, root + 12 + (kind === 'm' ? 3 : 4)];
}

const parse = (text, read) => {
  const words = text.trim().split(/[\s|]+/);
  const found = [];
  let beat = 0;
  for (let i = 0; i < words.length; i += 2) {
    const beats = Number(words[i + 1]);
    if (!(beats > 0)) throw new Error(`"${words[i]} ${words[i + 1]}" needs a number of beats`);
    if (words[i] !== '-') found.push([beat, read(words[i]), beats]);
    beat += beats;
  }
  return { found, beats: beat };
};

/** A clip of a tune. The chords must last exactly as long as the tune does. */
export function clip(name, bpm, notes, harmony) {
  const melody = parse(notes, noteOf);
  const chords = parse(harmony, chordOf);
  if (Math.abs(melody.beats - chords.beats) > 0.001) {
    throw new Error(`${name}: ${melody.beats} beats of tune, and ${chords.beats} of chords`);
  }
  const seconds = (melody.beats * 60) / bpm + 1.6;
  return { name, bpm, beats: melody.beats, melody: melody.found, chords: chords.found, seconds };
}

/** A clip of music the game already has. */
const ours = (name, tune, seconds) => ({ name, tune, seconds });

// prettier-ignore
export const CLIPS = [
  ours('jingle-bells', 'jingle', 12.5),
  ours('deck-the-halls', 'halls', 14),
  ours('we-wish-you', 'wish', 18.5),
  ours('carol-of-the-bells', 'carol', 16.5),

  clip('silent-night', 92, `
    G4 1.5 A4 .5 G4 1 | E4 3 | G4 1.5 A4 .5 G4 1 | E4 3 | D5 2 D5 1 | B4 3 | C5 2 C5 1 | G4 3`,
    'C 3 C 3 C 3 C 3 G 3 G 3 C 3 C 3'),

  clip('o-christmas-tree', 104, `
    C4 1 | F4 .75 F4 .25 F4 1 G4 1 | A4 .75 A4 .25 A4 1.5 A4 .5 | G4 .5 A4 .5 Bb4 1 E4 1 | G4 1 F4 1
    C4 1 | F4 .75 F4 .25 F4 1 G4 1 | A4 .75 A4 .25 A4 1.5 A4 .5 | G4 .5 A4 .5 Bb4 1 E4 1 | G4 1 F4 2`,
    'F 1 F 3 F 3 C 3 F 3 F 3 F 3 C 3 F 3'),

  clip('good-king-wenceslas', 138, `
    G4 1 G4 1 G4 1 A4 1 | G4 1 G4 1 D4 2 | E4 1 D4 1 E4 1 F#4 1 | G4 2 G4 2
    G4 1 G4 1 G4 1 A4 1 | G4 1 G4 1 D4 2 | E4 1 D4 1 E4 1 F#4 1 | G4 2 G4 2`,
    'G 4 G 4 C 2 D 2 G 4 G 4 G 4 C 2 D 2 G 4'),

  clip('joy-to-the-world', 104, `
    C5 1 B4 .75 A4 .25 G4 1.5 F4 .5 | E4 1 D4 1 C4 1.5 G4 .5 | A4 1.5 A4 .5 B4 1.5 B4 .5 | C5 3 - 1
    C5 .5 C5 .5 B4 .5 A4 .5 G4 .5 G4 .75 F4 .25 E4 .5 | C5 .5 C5 .5 B4 .5 A4 .5 G4 .5 G4 .75 F4 .25 E4 .5`,
    'C 4 G 2 C 2 F 2 G 2 C 4 C 4 C 4'),

  clip('god-rest-ye-merry', 138, `
    E4 1 | E4 1 B4 1 B4 1 A4 1 | G4 1 F#4 1 E4 1 D4 1 | E4 1 F#4 1 G4 1 A4 1 | B4 3
    E4 1 | E4 1 B4 1 B4 1 A4 1 | G4 1 F#4 1 E4 1 D4 1 | E4 1 F#4 1 G4 1 A4 1 | B4 3`,
    'Em 1 Em 4 G 2 D 2 Em 4 B 4 Em 4 G 2 D 2 Em 4 B 3'),

  clip('o-come-all-ye-faithful', 126, `
    G4 1 | G4 2 D4 1 G4 1 | A4 2 D4 2 | B4 1 A4 1 B4 1 C5 1 | B4 2 A4 1
    G4 1 | G4 2 F#4 1 E4 1 | F#4 1 G4 1 A4 1 B4 1 | F#4 2 E4 1.5 D4 .5 | D4 3`,
    'G 1 G 4 D 4 G 4 G 2 D 1 G 1 G 2 Em 2 D 2 G 2 D 2 A 2 D 3'),

  clip('hark-the-herald', 116, `
    D4 1 G4 1 G4 1.5 F#4 .5 | G4 1 B4 1 B4 1 A4 1 | D5 1 D5 1 D5 1.5 C5 .5 | B4 1 A4 1 B4 2
    D4 1 G4 1 G4 1.5 F#4 .5 | G4 1 B4 1 B4 1 A4 1 | D5 1 A4 1 A4 1.5 G4 .5 | F#4 1 E4 1 D4 2`,
    'G 4 G 3 D 1 G 4 G 1 D 1 G 2 G 4 G 3 D 1 D 4 A 2 D 2'),

  clip('the-first-noel', 112, `
    F#4 .5 E4 .5 | D4 1.5 E4 .5 F#4 .5 G4 .5 | A4 2 B4 .5 C#5 .5 | D5 1 C#5 1 B4 1 | A4 2
    B4 .5 C#5 .5 | D5 1 C#5 1 B4 1 | A4 1 B4 1 C#5 1 | D5 1 A4 1 G4 1 | F#4 3`,
    'D 1 D 3 D 3 G 3 D 2 G 1 D 2 G 1 A 3 D 2 G 1 D 3'),

  clip('ding-dong-merrily', 150, `
    C5 1 C5 1 D5 .5 C5 .5 B4 .5 A4 .5 | G4 3 G4 1 | A4 1 C5 1 C5 1 B4 1 | C5 2 C5 2
    G5 1.5 F5 .5 E5 .5 F5 .5 G5 .5 E5 .5 | F5 1.5 E5 .5 D5 .5 E5 .5 F5 .5 D5 .5
    E5 1.5 D5 .5 C5 .5 D5 .5 E5 .5 C5 .5 | D5 1.5 C5 .5 B4 .5 C5 .5 D5 .5 B4 .5`,
    'C 2 G 2 C 4 F 2 G 2 C 4 C 4 F 4 C 4 G 4'),

  clip('we-three-kings', 160, `
    B4 2 A4 1 G4 2 E4 1 | F#4 1 G4 1 F#4 1 E4 3 | B4 2 A4 1 G4 2 E4 1 | F#4 1 G4 1 F#4 1 E4 3
    G4 2 G4 1 A4 2 A4 1 | B4 2 B4 1 D5 1 C5 1 B4 1`,
    'Em 6 B 3 Em 3 Em 6 B 3 Em 3 G 3 D 3 G 6'),

  clip('auld-lang-syne', 108, `
    C4 1 | F4 1.5 F4 .5 F4 1 A4 1 | G4 1.5 F4 .5 G4 1 A4 1 | F4 1.5 F4 .5 A4 1 C5 1 | D5 3
    D5 1 | C5 1.5 A4 .5 A4 1 F4 1 | G4 1.5 F4 .5 G4 1 A4 1 | F4 1.5 D4 .5 D4 1 C4 1 | F4 3`,
    'F 1 F 4 C 4 F 4 Bb 4 F 4 C 4 Bb 2 C 2 F 3'),

  clip('ode-to-joy', 126, `
    E4 1 E4 1 F4 1 G4 1 | G4 1 F4 1 E4 1 D4 1 | C4 1 C4 1 D4 1 E4 1 | E4 1.5 D4 .5 D4 2 |
    E4 1 E4 1 F4 1 G4 1 | G4 1 F4 1 E4 1 D4 1 | C4 1 C4 1 D4 1 E4 1 | D4 1.5 C4 .5 C4 2`,
    'C 4 G 4 Am 4 G 4 C 4 G 4 Am 2 F 2 G 2 C 2'),
];
