// How the rules are said, in words a child gets. Made from the settings, so that tuning the points
// can't leave the screens saying something that is no longer true.
import type { RoundPlan, Scoring } from './settings.ts';
import type { Joker, MediaKind } from './types.ts';

const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

const points = (n: number) => `${Math.abs(n)} ${Math.abs(n) === 1 ? 'point' : 'points'}`;

/** The rule of a round, in one sentence. */
export function ruleOf(plan: RoundPlan, questions: number): string {
  if (plan.kind === 'speed') {
    return `Get ${questions} right as fast as you can: the quicker you finish, the more jokers you win.`;
  }
  const { right, rightAfter, wrong } = plan.scoring;
  const paid = right.filter((each) => each > 0).length;
  const parts: string[] = [];
  if (rightAfter > 0) {
    const quickerIsBetter = right.some((each) => each > rightAfter);
    parts.push('every right answer scores');
    if (quickerIsBetter) parts.push('the quickest scores most');
  } else if (paid === 1) parts.push('only the quickest right answer scores');
  else parts.push(`only the ${NUMBERS[paid] ?? paid} quickest right answers score`);
  if (wrong < 0) parts.push(`a wrong answer loses ${points(wrong)}`);

  const last = parts.pop() ?? '';
  const sentence = parts.length > 0 ? `${parts.join(', ')}, and ${last}` : last;
  const scores = `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`;
  return plan.kind === 'round' ? scores : `${BIG_SCREEN[plan.kind].rule} ${scores}`;
}

/** Where to look and listen in a picture round and a music round. Phones say it too. */
export const BIG_SCREEN: Record<MediaKind, { rule: string; now: string; icon: string }> = {
  picture: {
    rule: 'Every question has a picture on the big screen.',
    now: 'Look at the big screen',
    icon: '👀',
  },
  music: {
    rule: 'Every question has a clip to listen to, from the big screen.',
    now: 'Listen to the big screen',
    icon: '👂',
  },
};

export const ordinal = (n: number): string => {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const ending = teen ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${ending}`;
};

/** The points of a round, or what a speed round pays, one line each: ["1st", 15]. */
export function payTable(plan: RoundPlan): [string, number][] {
  const inOrder = (list: number[]): [string, number][] =>
    list.map((pays, i) => [ordinal(i + 1), pays]);
  return plan.kind === 'speed' ? inOrder(plan.jokers) : scoringTable(plan.scoring, inOrder);
}

const scoringTable = (
  { right, rightAfter, wrong }: Scoring,
  inOrder: (list: number[]) => [string, number][],
): [string, number][] => [
  ...inOrder(right),
  [right.length > 0 ? 'Other right answers' : 'Right answer', rightAfter],
  ['Wrong answer', wrong],
];

export const JOKER_WORDS: Record<Joker, { name: string; icon: string; does: string }> = {
  fifty: { name: '50/50', icon: '½', does: 'Takes away 2 wrong answers' },
  double: { name: 'Double', icon: '×2', does: 'Doubles what you get, plus or minus' },
  thief: { name: 'Thief', icon: '🦹', does: 'Take what a team gets, plus or minus' },
  block: { name: 'Block', icon: '✋', does: 'Stop another team answering' },
};

/** "christmas-films" is read as "Christmas films". */
export function categoryName(category: string): string {
  const words = category.replaceAll(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** +15, 0, −5, with a proper minus sign. */
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

export const score = (n: number) => (n < 0 ? `−${-n}` : `${n}`);

const JOLLY = ['Merry', 'Jolly', 'Frosty', 'Cosy', 'Sparkly', 'Snowy', 'Golden', 'Twinkly'];
const PLACES = [
  'Robin',
  'Reindeer',
  'Snowman',
  'Pudding',
  'Cracker',
  'Mistletoe',
  'Gingerbread',
  'Nutcracker',
  'Bauble',
  'Penguin',
];

/** A name for a quiz that nobody has named, such as "The Jolly Robin". */
export function madeUpName(random: () => number): string {
  const any = (words: string[]) => words[Math.floor(random() * words.length)] ?? '';
  return `The ${any(JOLLY)} ${any(PLACES)}`;
}
