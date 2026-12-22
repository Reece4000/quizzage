// Every number a game runs on. To tune one after a try-out, change it here, or for one run with
// QUIZZAGE_SETTINGS (see the README).
import type { Joker, MediaKind } from './types.ts';

/**
 * How one round scores an answer. The order is the one in which answers reached the server, counted
 * among the right ones only.
 */
export interface Scoring {
  /** What the quickest right team gets, then the next, and so on. */
  right: number[];
  /** What every right team after those gets. */
  rightAfter: number;
  /** What a wrong answer does to the score: 0, or less than 0 to take points off. */
  wrong: number;
}

export type RoundPlan =
  /** A picture round or a music round is played and scored like any other. */
  | { kind: 'round' | MediaKind; name: string; scoring: Scoring }
  /** Pays in jokers: the quickest team gets the first number, and so on. After the last, 0. */
  | { kind: 'speed'; name: string; jokers: number[] };

export type RoundKind = RoundPlan['kind'];

export interface Settings {
  /** The rounds of a game, in order, each with its own scoring. */
  rounds: RoundPlan[];
  /** The rounds a quiz can have besides, and which ordinary round each comes after, from 1. */
  mediaRounds: Record<MediaKind, { after: number; name: string; scoring: Scoring }>;
  questionsPerRound: number;
  /** In a picture round or a music round. */
  questionsPerMediaRound: number;
  /** How many a team has to get right to finish a speed round. */
  questionsPerSpeedRound: number;
  /** A round climbs through these, the same number of questions at each. */
  roundDifficulties: number[];
  /** The last round climbs through these instead. */
  lastRoundDifficulties: number[];
  /**
   * How many of the last round's questions are ones the children find easier, and how many are ones
   * the grandparents do. Fewer if the round is too short, or the bank has none marked.
   */
  forEachAgeInLastRound: number;
  /** The same for the ordinary rounds before it. */
  forEachAgeInOtherRounds: number;
  /** A speed round uses only these. */
  speedDifficulties: number[];
  /** What an x2 multiplies by. */
  doubleBy: number;
  /** How many of each joker a team starts with. */
  startingJokers: Record<Joker, number>;
  /** More questions for a speed round, for teams that get some wrong. As many as there are. */
  speedSpareQuestions: number;
  /** After a wrong answer the next question shows at once, but can't be answered this soon. */
  speedWaitSeconds: number;
  /** A speed round stops here even if some teams haven't finished. They win nothing. */
  speedLimitSeconds: number;
  /** How many people can share a phone. */
  maxTeamSize: number;
  maxTeams: number;
  jokerSeconds: number;
  /** The longest the game waits for the display to load a picture or a clip. Mostly it's no time. */
  cueSeconds: number;
  answerSeconds: number;
  /** The game moves on by itself. How long it stays on the rule of a round ... */
  introSeconds: number;
  /** ... on the 3, 2, 1 before a speed round ... */
  countdownSeconds: number;
  /** ... on the right answer ... */
  revealSeconds: number;
  /** ... on the scores after a round ... */
  scoresSeconds: number;
  /** ... and on the jokers won in a speed round. */
  speedResultsSeconds: number;
  /** Move on at once when nobody is being waited for: every team has answered, or is ready. */
  endEarly: boolean;
}

const ROUND_1: Scoring = { right: [15, 13, 11], rightAfter: 10, wrong: 0 };
const ROUND_2: Scoring = { right: [15, 10, 5], rightAfter: 0, wrong: -5 };
const ROUND_3: Scoring = { right: [20], rightAfter: 0, wrong: -10 };

const SPEED_JOKERS = [5, 4, 3, 2, 1];

export const DEFAULT_SETTINGS: Settings = {
  rounds: [
    { kind: 'round', name: 'Everyone scores', scoring: ROUND_1 },
    { kind: 'speed', name: 'Win more jokers', jokers: SPEED_JOKERS },
    { kind: 'round', name: 'Top three', scoring: ROUND_2 },
    { kind: 'speed', name: 'Win more jokers', jokers: SPEED_JOKERS },
    { kind: 'round', name: 'Fastest takes all', scoring: ROUND_3 },
  ],
  mediaRounds: {
    picture: { after: 1, name: 'Look closely', scoring: ROUND_1 },
    music: { after: 2, name: 'Listen closely', scoring: ROUND_1 },
  },
  questionsPerRound: 10,
  questionsPerMediaRound: 6,
  questionsPerSpeedRound: 5,
  roundDifficulties: [1, 2, 3, 4, 5],
  lastRoundDifficulties: [2, 3, 4, 5],
  forEachAgeInLastRound: 2,
  forEachAgeInOtherRounds: 1,
  speedDifficulties: [1, 2],
  doubleBy: 2,
  startingJokers: { fifty: 2, double: 2, thief: 2, block: 2 },
  speedSpareQuestions: 15,
  speedWaitSeconds: 1,
  speedLimitSeconds: 120,
  maxTeamSize: 3,
  maxTeams: 60,
  jokerSeconds: 10,
  cueSeconds: 8,
  answerSeconds: 20,
  introSeconds: 8,
  countdownSeconds: 3,
  revealSeconds: 6,
  scoresSeconds: 8,
  speedResultsSeconds: 8,
  endEarly: true,
};

type Check = (value: unknown) => boolean;

const isNumber: Check = (value) => typeof value === 'number' && Number.isFinite(value);
const isPositive: Check = (value) => isNumber(value) && Number(value) >= 0;
const isCount: Check = (value) => Number.isInteger(value) && Number(value) >= 1;
const isHowMany: Check = (value) => Number.isInteger(value) && Number(value) >= 0;
const listOf =
  (check: Check, min = 0): Check =>
  (value) =>
    Array.isArray(value) && value.length >= min && value.every(check);
/** An object with exactly these fields. */
const shape =
  (fields: Record<string, Check>): Check =>
  (value) =>
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).length === Object.keys(fields).length &&
    Object.entries(fields).every(([name, check]) => check((value as Record<string, unknown>)[name]));

const isScoring = shape({ right: listOf(isNumber), rightAfter: isNumber, wrong: isNumber });
const isText: Check = (value) => typeof value === 'string';
const isRound = shape({
  kind: (value) => value === 'round',
  name: isText,
  scoring: isScoring,
});
const isSpeedRound = shape({
  kind: (value) => value === 'speed',
  name: isText,
  jokers: listOf(isHowMany),
});
const isMediaRound = shape({ after: isCount, name: isText, scoring: isScoring });
const isDifficulty: Check = (value) => isCount(value) && Number(value) <= 5;

const CHECKS: Record<keyof Settings, Check> = {
  rounds: listOf((value) => isRound(value) || isSpeedRound(value), 1),
  mediaRounds: shape({ picture: isMediaRound, music: isMediaRound }),
  questionsPerRound: isCount,
  questionsPerMediaRound: isCount,
  questionsPerSpeedRound: isCount,
  roundDifficulties: listOf(isDifficulty, 1),
  lastRoundDifficulties: listOf(isDifficulty, 1),
  forEachAgeInLastRound: isHowMany,
  forEachAgeInOtherRounds: isHowMany,
  speedDifficulties: listOf(isDifficulty, 1),
  doubleBy: isPositive,
  startingJokers: shape({
    fifty: isHowMany,
    double: isHowMany,
    thief: isHowMany,
    block: isHowMany,
  }),
  speedSpareQuestions: isHowMany,
  speedWaitSeconds: isPositive,
  speedLimitSeconds: isCount,
  maxTeamSize: isCount,
  maxTeams: isCount,
  jokerSeconds: isPositive,
  cueSeconds: isCount,
  answerSeconds: isCount,
  introSeconds: isCount,
  countdownSeconds: isCount,
  revealSeconds: isCount,
  scoresSeconds: isCount,
  speedResultsSeconds: isCount,
  endEarly: (value) => typeof value === 'boolean',
};

/** The defaults with some of them replaced. Throws on a name or a value that makes no sense. */
export function settingsWith(overrides: unknown): Settings {
  if (typeof overrides !== 'object' || overrides === null || Array.isArray(overrides)) {
    throw new Error('Settings must be an object, such as {"answerSeconds": 30}');
  }
  for (const [name, value] of Object.entries(overrides)) {
    const check = Object.hasOwn(CHECKS, name) ? CHECKS[name as keyof Settings] : undefined;
    if (!check) throw new Error(`There is no setting called "${name}"`);
    if (!check(value)) throw new Error(`"${name}" can't be ${JSON.stringify(value)}`);
  }
  return { ...DEFAULT_SETTINGS, ...overrides };
}

/** The same settings with a picture round, a music round or both put in among the rounds. */
export function withMediaRounds(settings: Settings, kinds: readonly MediaKind[]): Settings {
  let ordinary = 0;
  const rounds = settings.rounds.flatMap((plan): RoundPlan[] => {
    if (plan.kind !== 'round') return [plan];
    ordinary += 1;
    const here = kinds.filter((kind) => settings.mediaRounds[kind].after === ordinary);
    return [
      plan,
      ...here.map((kind) => {
        const { name, scoring } = settings.mediaRounds[kind];
        return { kind, name, scoring };
      }),
    ];
  });
  return { ...settings, rounds };
}
