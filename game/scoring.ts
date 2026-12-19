// What an answer is worth, and who is ahead.
import { blockOn } from './jokers.ts';
import type { Scoring, Settings } from './settings.ts';
import type { Answer, Play, Team, TeamResult } from './types.ts';

/** `place` is the team's place among the right answers, from 1, or null for a wrong one. */
export const pointsForAnswer = (scoring: Scoring, place: number | null) =>
  place === null ? scoring.wrong : (scoring.right[place - 1] ?? scoring.rightAfter);

/** An x2 doubles what the team gets on the question, and that includes points off. */
export const doubled = (points: number, settings: Settings) => points * settings.doubleBy;

/**
 * All the jokers on a question take effect at once. First each team's own answer is worth what it
 * is worth. Then whatever a thief's target got goes to the thief instead, points off included. Only
 * what a team got for its own answer moves, never what its thief brings in, so it doesn't matter in
 * which order thieves were played, or that two teams robbed each other.
 */
export function scoreQuestion(
  teams: Team[],
  plays: Play[],
  answers: Answer[],
  correct: number,
  scoring: Scoring,
  settings: Settings,
): Record<string, TeamResult> {
  const right = answers
    .filter((answer) => answer.choice === correct)
    .toSorted((a, b) => a.seq - b.seq)
    .map((answer) => answer.team);
  const placeOf = (team: string) => (right.includes(team) ? right.indexOf(team) + 1 : null);

  const earned = new Map(
    answers.map(({ team }) => {
      const points = pointsForAnswer(scoring, placeOf(team));
      const hasDouble = plays.some((play) => play.joker === 'double' && play.team === team);
      return [team, hasDouble ? doubled(points, settings) : points];
    }),
  );
  return Object.fromEntries(
    teams.map(({ id }): [string, TeamResult] => {
      const own = earned.get(id) ?? 0;
      const theft = plays.find((play) => play.joker === 'thief' && play.team === id);
      const stolen = theft?.target ? (earned.get(theft.target) ?? 0) : 0;
      const stolenBy =
        plays.find((play) => play.joker === 'thief' && play.target === id)?.team ?? null;
      return [
        id,
        {
          right: earned.has(id) ? placeOf(id) !== null : null,
          place: placeOf(id),
          earned: own,
          stolen,
          stolenBy,
          blockedBy: blockOn(plays, id)?.team ?? null,
          gained: (stolenBy ? 0 : own) + stolen,
        },
      ];
    }),
  );
}

export interface Standing {
  team: string;
  score: number;
  /** From 1. Teams level on points share a place, and the next place is skipped. */
  place: number;
}

export function standings(teams: Team[]): Standing[] {
  return teams
    .map((team) => ({
      team: team.id,
      score: team.score,
      place: 1 + teams.filter((other) => other.score > team.score).length,
    }))
    .toSorted((a, b) => a.place - b.place);
}
