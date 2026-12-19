// What a team may play, on whom, and what a speed round pays.
import { type Hand, type Joker, JOKERS, type Play, type Team } from './types.ts';

export const needsTarget = (joker: Joker) => joker === 'thief' || joker === 'block';

/** One thief and one block per team per question: first come, first served. */
export const isTaken = (plays: Play[], joker: Joker, target: string) =>
  plays.some((play) => play.joker === joker && play.target === target);

/** One joker per team per question. */
export const hasPlayed = (plays: Play[], team: string) => plays.some((play) => play.team === team);

/** Whether a team has anything left that it could play right now. */
export function canPlay(teams: Team[], plays: Play[], team: Team): boolean {
  if (hasPlayed(plays, team.id)) return false;
  return JOKERS.some(
    (joker) =>
      team.jokers[joker] > 0 &&
      (!needsTarget(joker) ||
        teams.some((other) => other.id !== team.id && !isTaken(plays, joker, other.id))),
  );
}

export const blockOn = (plays: Play[], team: string) =>
  plays.find((play) => play.joker === 'block' && play.target === team);

export const hasFifty = (plays: Play[], team: string) =>
  plays.some((play) => play.joker === 'fifty' && play.team === team);

/**
 * Which jokers a team gets when it wins a number of them: one at a time, each of the kind it holds
 * fewest of, so a hand evens out.
 */
export function jokersWon(hand: Hand, count: number): Hand {
  const won: Hand = { fifty: 0, double: 0, thief: 0, block: 0 };
  for (let i = 0; i < count; i++) {
    const fewest = JOKERS.reduce((a, b) => (hand[b] + won[b] < hand[a] + won[a] ? b : a));
    won[fewest] += 1;
  }
  return won;
}

export const addHands = (a: Hand, b: Hand): Hand => ({
  fifty: a.fifty + b.fifty,
  double: a.double + b.double,
  thief: a.thief + b.thief,
  block: a.block + b.block,
});
