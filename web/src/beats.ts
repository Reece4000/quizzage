// When things happen within a screen, in seconds after it opens. The sounds, the pictures on the
// display and the phones all keep to these, so that they land together.
export const REVEAL = {
  /** The wrong answers drop out one by one ... */
  wrong: [0.15, 0.35, 0.55],
  /** ... then the right one is lit, and phones say how their team did ... */
  right: 0.85,
  /** ... then who was quickest ... */
  order: 1.1,
  /** ... then the jokers are unmasked, one after another ... */
  jokers: 1.5,
  eachJoker: 0.3,
  /** ... and the points go on. */
  scores: 1.9,
};

/** How long the curtain takes to close. Behind it the next screen is put up. */
export const CURTAIN = 0.42;

export const FIRST_STEP = 1.4;
export const EACH_STEP = 1.5;
/** A longer roll of the drums before the last one. */
export const WINNER = 0.8;

/** When each place steps up at the end: the lowest first, and the winner last. */
export function podiumTimes(places: number[]): Map<number, number> {
  const inOrder = [...new Set(places)].toSorted((a, b) => b - a);
  return new Map(
    inOrder.map((place, i) => [place, FIRST_STEP + i * EACH_STEP + (place === 1 ? WINNER : 0)]),
  );
}

/** A phone must not give the winner away before the display does. */
export const finalWait = (teams: number) =>
  podiumTimes([1, 2, 3].slice(0, teams)).get(1) ?? FIRST_STEP;
