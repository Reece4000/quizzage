// The scores of a game worked out a second time, straight from its log and the rules as they are
// written down, without any of the game's own code. What people saw has to agree with it.
import { readFileSync } from 'node:fs';

interface Question {
  text: string;
  correct: number;
  choices: string[];
  fact?: string;
  media?: { kind: string; file: string; key: string; credit?: string };
}

export interface Line {
  type: string;
  seq: number;
  at: number;
  outcome: string;
  team?: string;
  name?: string;
  q?: string;
  choice?: number;
  joker?: string;
  target?: string;
  rounds?: { kind: 'round' | 'speed' | 'picture' | 'music'; questions: Question[] }[];
}

const PAY = [
  { right: [15, 13, 11], after: 10, wrong: 0 },
  { right: [15, 10, 5], after: 0, wrong: -5 },
  { right: [20], after: 0, wrong: -10 },
];

export const readLines = (path: string): Line[] =>
  readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Line);

export const roundsOf = ([first]: Line[]) => first?.rounds ?? [];

export function tally(lines: Line[]) {
  const names = new Map<string, string>();
  const scores = new Map<string, number>();
  for (const { type, team = '', name = '' } of lines) {
    if (type !== 'joined') continue;
    names.set(team, name);
    scores.set(team, 0);
  }
  const rounds = roundsOf(lines);
  let ordinary = 0;
  for (const [r, round] of rounds.entries()) {
    if (round.kind === 'speed') continue;
    // A picture round and a music round score as the first round does.
    const pay = PAY[round.kind === 'round' ? ordinary : 0];
    if (round.kind === 'round') ordinary += 1;
    for (const [i, question] of round.questions.entries()) {
      const here = lines.filter((line) => line.q === `${r}.${i}`);
      const plays = here.filter((line) => line.type === 'joker' && line.outcome === 'played');
      const answers = here
        .filter((line) => line.type === 'answer' && line.outcome === 'locked')
        .toSorted((a, b) => a.seq - b.seq);
      const own = new Map<string, number>();
      let place = 0;
      for (const { team = '', choice } of answers) {
        let points = pay?.wrong ?? 0;
        if (choice === question.correct) {
          points = pay?.right[place] ?? pay?.after ?? 0;
          place += 1;
        }
        const doubled = plays.some((play) => play.joker === 'double' && play.team === team);
        own.set(team, doubled ? points * 2 : points);
      }
      const thefts = plays.filter((play) => play.joker === 'thief');
      for (const [team, score] of scores) {
        const robbed = thefts.some((theft) => theft.target === team);
        const stolen = thefts
          .filter((theft) => theft.team === team)
          .reduce((sum, theft) => sum + (own.get(theft.target ?? '') ?? 0), 0);
        scores.set(team, score + (robbed ? 0 : (own.get(team) ?? 0)) + stolen);
      }
    }
  }
  const named = [...scores].map(([team, score]) => [names.get(team) ?? team, score] as const);
  return Object.fromEntries(named) as Record<string, number>;
}
