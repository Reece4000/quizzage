// Which questions a game uses, and in what order.
import { type Random, shuffle } from './random.ts';
import type { Settings } from './settings.ts';
import type { Question, Round } from './types.ts';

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
}

/** Spreads the levels over a round, in order: 10 questions over 1 to 5 is 1 1 2 2 3 3 4 4 5 5. */
export const climb = (count: number, levels: number[]) => {
  const inOrder = levels.toSorted((a, b) => a - b);
  return Array.from(
    { length: count },
    (_, i) => inOrder[Math.floor((i * inOrder.length) / count)] ?? 1,
  );
};

export class NotEnoughQuestions extends Error {}

/** Draws every question of a game: none twice, each round rising, categories mixed. */
export function pickRounds(bank: BankQuestion[], settings: Settings, random: Random): Round[] {
  const left = new Set(shuffle(bank, random));

  const take = (level: number, used: Map<string, number>, only?: number[]) => {
    const open = [...left].filter((q) => !only || only.includes(q.difficulty));
    // The nearest difficulty, if the one wanted has run out. Then the category used least so far.
    const [best] = open.toSorted(
      (a, b) =>
        Math.abs(a.difficulty - level) - Math.abs(b.difficulty - level) ||
        (used.get(a.category) ?? 0) - (used.get(b.category) ?? 0),
    );
    if (!best) {
      const which = only ? ` of difficulty ${only.join(' or ')}` : '';
      throw new NotEnoughQuestions(`There aren't enough questions${which} for a whole game`);
    }
    left.delete(best);
    used.set(best.category, (used.get(best.category) ?? 0) + 1);
    return best;
  };

  const draw = (count: number, levels: number[], only?: number[]) => {
    const used = new Map<string, number>();
    return climb(count, levels)
      .map((level) => take(level, used, only))
      .toSorted((a, b) => a.difficulty - b.difficulty)
      .map((question) => deal(question, random));
  };

  // Speed rounds choose first, because only they insist on the easy ones.
  const { speedDifficulties } = settings;
  const speed = settings.rounds.map(({ kind }) =>
    kind === 'speed'
      ? draw(settings.questionsPerSpeedRound, speedDifficulties, speedDifficulties)
      : null,
  );
  const rounds = settings.rounds.map(({ kind }, i) => ({
    kind,
    questions: speed[i] ?? draw(settings.questionsPerRound, settings.roundDifficulties),
  }));
  // What is left over then goes to the speed rounds, a share each.
  const easy = [...left].filter((q) => speedDifficulties.includes(q.difficulty));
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
  };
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
  return undefined;
}
