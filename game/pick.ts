// Which questions a game uses, and in what order.
import { type Random, shuffle } from './random.ts';
import type { QuestionSet } from './sets.ts';
import type { Settings } from './settings.ts';
import { MEDIA, type Media, type MediaKind, type Question, type Round } from './types.ts';

/** A question as it is written in questions/<category>.json. */
export interface BankQuestion {
  id: string;
  category: string;
  question: string;
  correct: string;
  wrong: string[];
  fact?: string;
  source?: string;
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
 * Draws every question of a game: none twice, in no order, and categories mixed within each round.
 * What a picture or a clip is about isn't asked again in words, as long as there is something else
 * to ask.
 */
export function pickRounds(bank: BankQuestion[], settings: Settings, random: Random): Round[] {
  const mixed = Map.groupBy(shuffle(bank, random), mediaOf);
  const left = new Set(mixed.get(undefined));
  /** The pages that the pictures and clips come from. Two questions from one page are about one thing. */
  const shown = new Set<string>();
  const isShown = ({ source }: BankQuestion) => source !== undefined && shown.has(source);

  const draw = (count: number, from = left) => {
    const used = new Map<string, number>();
    return Array.from({ length: count }, () => {
      // One that no picture or clip is about. Then the category used least so far in this round.
      const [best] = [...from].toSorted(
        (a, b) =>
          Number(isShown(a)) - Number(isShown(b)) ||
          (used.get(a.category) ?? 0) - (used.get(b.category) ?? 0),
      );
      if (!best) throw new NotEnoughQuestions("There aren't enough questions for a whole game");
      from.delete(best);
      used.set(best.category, (used.get(best.category) ?? 0) + 1);
      return best;
    });
  };

  // The pictures and clips come first, so that the other rounds can keep off what they are about.
  const media = settings.rounds.map(({ kind }) => {
    if (kind !== 'picture' && kind !== 'music') return null;
    if (!hasRound(bank, kind, settings)) {
      throw new NotEnoughQuestions(`There aren't enough questions for a ${kind} round`);
    }
    const questions = draw(settings.questionsPerMediaRound, new Set(mixed.get(kind)));
    for (const { source } of questions) if (source) shown.add(source);
    return questions;
  });
  const { questionsPerRound, questionsPerSpeedRound, speedSpareQuestions } = settings;
  const rounds = settings.rounds.map(({ kind }, i) => ({
    kind,
    questions: media[i] ?? draw(kind === 'speed' ? questionsPerSpeedRound : questionsPerRound),
  }));
  // What is left over then goes to the speed rounds, a share each.
  const over = [...left].filter((question) => !isShown(question));
  const speedRounds = rounds.filter(({ kind }) => kind === 'speed').length;
  const share = Math.min(Math.floor(over.length / Math.max(1, speedRounds)), speedSpareQuestions);
  return rounds.map(({ kind, questions }) => {
    const all = kind === 'speed' ? [...questions, ...over.splice(0, share)] : questions;
    return { kind, questions: all.map((question) => deal(question, random)) };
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
  const { wrong } = q;
  if (!Array.isArray(wrong) || wrong.length !== 3 || !wrong.every(text)) {
    return '"wrong" must be three answers';
  }
  const answers = [q.correct, ...wrong].map((answer) => String(answer).trim().toLowerCase());
  if (new Set(answers).size !== 4) return 'two of its answers are the same';
  for (const field of ['fact', 'source']) {
    if (q[field] !== undefined && typeof q[field] !== 'string') return `"${field}" must be text`;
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
