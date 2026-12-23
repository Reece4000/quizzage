// Which questions a game uses, and in what order.
import { type Random, shuffle } from './random.ts';
import type { QuestionSet } from './sets.ts';
import type { Settings } from './settings.ts';
import { MEDIA, type Media, type MediaKind, type Question, type Round } from './types.ts';

/** Who may find a question easier than the rest of the room does. */
export const AGES = ['kids', 'grandparents'] as const;
export type Age = (typeof AGES)[number];

/** A question as it is written in questions/<category>.json. */
export interface BankQuestion {
  id: string;
  category: string;
  difficulty: number;
  question: string;
  correct: string;
  wrong: string[];
  fact?: string;
  source?: string;
  /** Left out when it is for everyone. */
  for?: Age;
  /** A file in questions/media/, for the picture round. */
  picture?: string;
  /** A file in questions/media/, for the music round. */
  music?: string;
  /** What to thank its maker with. It's in CREDITS.md, and put here when the bank is read. */
  credit?: string;
}

/** Whether it's for the picture round or the music round. It then isn't for any other. */
export const mediaOf = (question: BankQuestion): MediaKind | undefined =>
  MEDIA.find((kind) => question[kind] !== undefined);

/** Small letters, so that a file is found on every computer, and nothing that leads elsewhere. */
export const MEDIA_FILE: Record<MediaKind, RegExp> = {
  picture: /^[a-z0-9-]+\.(jpg|png|webp)$/,
  music: /^[a-z0-9-]+\.mp3$/,
};

/** Whether there are enough for a picture round, or a music round. */
export const hasRound = (bank: BankQuestion[], kind: MediaKind, settings: Settings) =>
  bank.filter((question) => mediaOf(question) === kind).length >= settings.questionsPerMediaRound;

/** Spreads the levels over a round, in order: 10 questions over 1 to 5 is 1 1 2 2 3 3 4 4 5 5. */
export const climb = (count: number, levels: number[]) => {
  const inOrder = levels.toSorted((a, b) => a - b);
  return Array.from(
    { length: count },
    (_, i) => inOrder[Math.floor((i * inOrder.length) / count)] ?? 1,
  );
};

export class NotEnoughQuestions extends Error {}

/** The questions of a set. */
export const questionsIn = (bank: BankQuestion[], { categories }: QuestionSet) =>
  bank.filter(({ category }) => categories.includes(category));

/** Whether these make a whole game. Which ones are drawn makes no difference, so any draw will do. */
export function makesAGame(bank: BankQuestion[], settings: Settings): boolean {
  try {
    pickRounds(bank, settings, () => 0);
    return true;
  } catch (error) {
    if (error instanceof NotEnoughQuestions) return false;
    throw error;
  }
}

/**
 * Draws every question of a game: none twice, each round rising, categories mixed, and in the
 * ordinary rounds some for the children and some for the grandparents. What a picture or a clip is
 * about isn't asked again in words, as long as there is something else to ask.
 */
export function pickRounds(bank: BankQuestion[], settings: Settings, random: Random): Round[] {
  const mixed = Map.groupBy(shuffle(bank, random), mediaOf);
  const left = new Set(mixed.get(undefined));
  /** The pages that the pictures and clips come from. Two questions from one page are about one thing. */
  const shown = new Set<string>();
  const isShown = ({ source }: BankQuestion) => source !== undefined && shown.has(source);

  const choose = (question: BankQuestion, used: Map<string, number>, from = left) => {
    from.delete(question);
    used.set(question.category, (used.get(question.category) ?? 0) + 1);
    return question;
  };

  const take = (level: number, used: Map<string, number>, only?: number[], from = left) => {
    const open = [...from].filter((q) => !only || only.includes(q.difficulty));
    // One that no picture or clip is about. Then the nearest difficulty, if the one wanted has run
    // out. Then one for everyone, because the rounds have chosen theirs for an age already. Then
    // the category used least so far.
    const [best] = open.toSorted(
      (a, b) =>
        Number(isShown(a)) - Number(isShown(b)) ||
        Math.abs(a.difficulty - level) - Math.abs(b.difficulty - level) ||
        Number(Boolean(a.for)) - Number(Boolean(b.for)) ||
        (used.get(a.category) ?? 0) - (used.get(b.category) ?? 0),
    );
    if (!best) {
      const which = only ? ` of difficulty ${only.join(' or ')}` : '';
      throw new NotEnoughQuestions(`There aren't enough questions${which} for a whole game`);
    }
    return choose(best, used, from);
  };

  const drawMedia = (kind: MediaKind) => {
    const { questionsPerMediaRound, roundDifficulties } = settings;
    if (!hasRound(bank, kind, settings)) {
      throw new NotEnoughQuestions(`There aren't enough questions for a ${kind} round`);
    }
    const from = new Set(mixed.get(kind));
    const used = new Map<string, number>();
    return climb(questionsPerMediaRound, roundDifficulties).map((level) => {
      const question = take(level, used, undefined, from);
      if (question.source) shown.add(question.source);
      return question;
    });
  };

  const draw = (levels: number[], used: Map<string, number>, only?: number[]) =>
    levels.map((level) => take(level, used, only));

  const inOrder = (questions: BankQuestion[]) =>
    questions
      .toSorted((a, b) => a.difficulty - b.difficulty)
      .map((question) => deal(question, random));

  /**
   * Chooses up to this many for each age, in turn, and takes their difficulties out of `levels`.
   * One is only chosen at a difficulty the round still wants, so the round climbs as it would have.
   */
  const takeForAges = (each: number, levels: number[], used: Map<string, number>) => {
    const ages = shuffle([...AGES], random);
    const chosen: BankQuestion[] = [];
    for (let turn = 0; turn < each * ages.length; turn++) {
      const age = ages[turn % ages.length];
      const [best] = [...left]
        .filter((q) => q.for === age && levels.includes(q.difficulty) && !isShown(q))
        .toSorted((a, b) => (used.get(a.category) ?? 0) - (used.get(b.category) ?? 0));
      if (!best) continue;
      levels.splice(levels.indexOf(best.difficulty), 1);
      chosen.push(choose(best, used));
    }
    return chosen;
  };

  // The pictures and clips come first, so that the other rounds can keep off what they are about.
  const media = settings.rounds.map(({ kind }) =>
    kind === 'picture' || kind === 'music' ? drawMedia(kind) : null,
  );
  // Then the speed rounds, because only they insist on the easy ones.
  const { speedDifficulties } = settings;
  const speed = settings.rounds.map(({ kind }) =>
    kind === 'speed'
      ? draw(
          climb(settings.questionsPerSpeedRound, speedDifficulties),
          new Map(),
          speedDifficulties,
        )
      : null,
  );
  // Then every other round chooses the ones for an age, the last round first, as it has the most.
  const lastRound = settings.rounds.findLastIndex(({ kind }) => kind === 'round');
  const plans = settings.rounds.map((_, i) => ({
    levels: climb(
      settings.questionsPerRound,
      i === lastRound ? settings.lastRoundDifficulties : settings.roundDifficulties,
    ),
    used: new Map<string, number>(),
    forAges: [] as BankQuestion[],
  }));
  for (const [i, plan] of [...plans.entries()].toReversed()) {
    if (settings.rounds[i]?.kind !== 'round') continue;
    const { forEachAgeInLastRound, forEachAgeInOtherRounds } = settings;
    const each = i === lastRound ? forEachAgeInLastRound : forEachAgeInOtherRounds;
    plan.forAges = takeForAges(each, plan.levels, plan.used);
  }
  const rounds = settings.rounds.map(({ kind }, i) => {
    const { forAges = [], levels = [], used = new Map() } = plans[i] ?? {};
    return {
      kind,
      questions: inOrder(media[i] ?? speed[i] ?? [...forAges, ...draw(levels, used)]),
    };
  });
  // What is left over then goes to the speed rounds, a share each.
  const easy = [...left].filter((q) => speedDifficulties.includes(q.difficulty) && !isShown(q));
  const share = Math.floor(easy.length / Math.max(1, speed.filter(Boolean).length));
  return rounds.map(({ kind, questions }) => {
    if (kind !== 'speed') return { kind, questions };
    const spare = easy.splice(0, Math.min(share, settings.speedSpareQuestions));
    return { kind, questions: [...questions, ...spare.map((question) => deal(question, random))] };
  });
}

/** Shuffles the four answers, and settles which two a 50/50 would take away. */
function deal(from: BankQuestion, random: Random): Question {
  const choices = shuffle([from.correct, ...from.wrong], random);
  const correct = choices.indexOf(from.correct);
  const removes = shuffle(
    choices.map((_, i) => i).filter((i) => i !== correct),
    random,
  )
    .slice(0, 2)
    .toSorted((a, b) => a - b);
  return {
    id: from.id,
    category: from.category,
    difficulty: from.difficulty,
    text: from.question,
    choices,
    correct,
    removes,
    ...(from.fact && { fact: from.fact }),
    ...mediaFor(from, random),
  };
}

function mediaFor(from: BankQuestion, random: Random): { media?: Media } {
  const kind = mediaOf(from);
  const file = kind && from[kind];
  if (!file) return {};
  // As hard to guess as the random numbers it's made from: 128 bits of them.
  const key = Array.from({ length: 4 }, () =>
    Math.floor(random() * 2 ** 32)
      .toString(16)
      .padStart(8, '0'),
  ).join('');
  return { media: { kind, file, key, ...(from.credit && { credit: from.credit }) } };
}

const text = (value: unknown) => typeof value === 'string' && value.trim() !== '';

/** What is wrong with a question from the bank, or undefined if it can be used. */
export function problemWith(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) return 'it is not an object';
  const q = value as Record<string, unknown>;
  for (const field of ['id', 'category', 'question', 'correct']) {
    if (!text(q[field])) return `"${field}" is missing or empty`;
  }
  if (!Number.isInteger(q.difficulty) || Number(q.difficulty) < 1 || Number(q.difficulty) > 5) {
    return '"difficulty" must be a whole number from 1 to 5';
  }
  const { wrong } = q;
  if (!Array.isArray(wrong) || wrong.length !== 3 || !wrong.every(text)) {
    return '"wrong" must be three answers';
  }
  const answers = [q.correct, ...wrong].map((answer) => String(answer).trim().toLowerCase());
  if (new Set(answers).size !== 4) return 'two of its answers are the same';
  for (const field of ['fact', 'source']) {
    if (q[field] !== undefined && typeof q[field] !== 'string') return `"${field}" must be text`;
  }
  if (q.for !== undefined && !AGES.some((age) => age === q.for)) {
    return `"for" must be ${AGES.map((age) => `"${age}"`).join(' or ')}, or left out`;
  }
  if (q.picture !== undefined && q.music !== undefined) return 'it has both "picture" and "music"';
  for (const kind of MEDIA) {
    const file = q[kind];
    if (file !== undefined && !(typeof file === 'string' && MEDIA_FILE[kind].test(file))) {
      return `"${kind}" must be the name of a file, such as ${kind === 'music' ? 'tune.mp3' : 'robin.jpg'}`;
    }
  }
  return undefined;
}
