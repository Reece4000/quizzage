// What each screen is told. Everything a phone, the big screen or the quiz master's page receives
// about a game is built here, so this is the one place a secret could get out:
// - no question while jokers are being picked, not even to the quiz master;
// - no right answer before the reveal, not even to the quiz master, who may be playing too.
import { hasFifty, blockOn, canPlay, isTaken } from './jokers.ts';
import { questionAt } from './engine.ts';
import { standings } from './scoring.ts';
import type { RoundPlan } from './settings.ts';
import {
  type Game,
  type Hand,
  type Joker,
  type Phase,
  type Play,
  questionKey,
  type Team,
  type TeamResult,
} from './types.ts';

export interface TeamLabel {
  id: string;
  name: string;
  emoji: string;
}

export interface Place extends TeamLabel {
  place: number;
  score: number;
}

/** Where the game is: "Round 2, question 4 of 10". Counts from 1. */
export interface Where {
  round: number;
  rounds: number;
  /** What kind of round, and how it scores or pays. */
  plan: RoundPlan;
  /** Rounds of each kind are numbered on their own: "Round 2" follows "Speed round 1". */
  number: number;
  question: number;
  questions: number;
}

export interface ShownPlay {
  team: TeamLabel;
  joker: Joker;
  target: TeamLabel | null;
  /** At the reveal, what a thief came away with. */
  stolen?: number;
}

export interface OpenQuestion {
  q: string;
  text: string;
  category: string;
  choices: string[];
}

export interface ShownAnswer {
  team: TeamLabel;
  choice: number;
  ms: number;
  right: boolean;
  /** What the answer itself was worth, before any thief. */
  earned: number;
}

export interface Target extends TeamLabel {
  taken: boolean;
}

export type TeamStage =
  | { name: 'lobby'; teams: number }
  | { name: 'intro'; where: Where }
  | {
      name: 'joker';
      where: Where;
      q: string;
      deadline: number;
      seconds: number;
      played: { joker: Joker; target: TeamLabel | null } | null;
      canPlay: boolean;
      targets: Record<'thief' | 'block', Target[]>;
    }
  | {
      name: 'answer';
      where: Where;
      question: OpenQuestion;
      deadline: number;
      seconds: number;
      removed: number[];
      joker: Joker | null;
      blockedBy: TeamLabel | null;
      locked: number | null;
    }
  | {
      name: 'reveal';
      where: Where;
      question: OpenQuestion;
      correct: number;
      choice: number | null;
      result: Omit<TeamResult, 'stolenBy' | 'blockedBy'> & {
        doubled: boolean;
        stolenBy: TeamLabel | null;
        stolenFrom: TeamLabel | null;
        blockedBy: TeamLabel | null;
      };
      place: number;
    }
  | { name: 'scores'; where: Where; place: number; teams: number }
  | {
      name: 'speed';
      where: Where;
      /** null once the team has finished. */
      question: OpenQuestion | null;
      tried: number[];
      waitUntil: number;
      waitSeconds: number;
      deadline: number;
      seconds: number;
      /** From 1, once the team has finished. */
      finished: number | null;
    }
  | { name: 'speedResults'; where: Where; finished: number | null; won: Hand | null }
  | { name: 'final'; place: number; teams: number; shared: boolean };

/** What a team's phone gets. */
export interface TeamView {
  role: 'team';
  code: string;
  team: TeamLabel & { score: number; jokers: Hand };
  stage: TeamStage;
}

/** What the whole room may see: the big screen shows it, and the quiz master's page sums it up. */
export type RoomStage =
  | { name: 'lobby'; teams: (TeamLabel & { people: number })[] }
  | { name: 'intro'; where: Where; waitSeconds: number }
  | {
      name: 'joker';
      where: Where;
      deadline: number;
      seconds: number;
      teams: (TeamLabel & { ready: boolean })[];
    }
  | {
      name: 'answer';
      where: Where;
      question: OpenQuestion;
      deadline: number;
      seconds: number;
      plays: ShownPlay[];
      teams: (TeamLabel & { answered: boolean; blocked: boolean })[];
    }
  | {
      name: 'reveal';
      where: Where;
      question: OpenQuestion;
      correct: number;
      fact: string | null;
      plays: ShownPlay[];
      /** In the order they came in. */
      answers: ShownAnswer[];
      standings: (Place & { gained: number })[];
    }
  | { name: 'scores'; where: Where; standings: Place[] }
  | {
      name: 'speed';
      where: Where;
      deadline: number;
      seconds: number;
      teams: (TeamLabel & { done: number; finished: number | null })[];
    }
  | {
      name: 'speedResults';
      where: Where;
      finished: (TeamLabel & { won: Hand; ms: number })[];
    }
  | { name: 'final'; standings: Place[] };

export interface ScreenView {
  role: 'screen';
  code: string;
  joinUrl: string;
  stage: RoomStage;
}

export interface HostView {
  role: 'host';
  code: string;
  joinUrl: string;
  /** Sent back with "next", so a double tap can't skip a screen. */
  step: number;
  stage: RoomStage;
  teams: (TeamLabel & { people: number; here: boolean })[];
}

const label = ({ id, name, emoji }: Team): TeamLabel => ({ id, name, emoji });

const labelOf = (game: Game, id: string | null | undefined): TeamLabel | null => {
  const team = game.teams.find((t) => t.id === id);
  return team ? label(team) : null;
};

function whereIs(game: Game, round: number, index = 0): Where {
  const plan = game.settings.rounds[round];
  if (!plan) throw new Error(`There is no round ${round}`);
  return {
    round: round + 1,
    rounds: game.rounds.length,
    plan,
    number: game.rounds.slice(0, round + 1).filter((r) => r.kind === plan.kind).length,
    question: index + 1,
    questions: game.rounds[round]?.questions.length ?? 0,
  };
}

function openQuestion(game: Game, round: number, index: number): OpenQuestion {
  const { text, category, choices } = questionAt(game, round, index);
  return { q: questionKey(round, index), text, category, choices };
}

const places = (game: Game): Place[] =>
  standings(game.teams).flatMap(({ team, place, score }) => {
    const found = labelOf(game, team);
    return found ? [{ ...found, place, score }] : [];
  });

const placeOf = (game: Game, team: Team) =>
  standings(game.teams).find((s) => s.team === team.id)?.place ?? game.teams.length;

const finishedAt = (finished: string[], team: string) => {
  const place = finished.indexOf(team);
  return place < 0 ? null : place + 1;
};

const shownPlays = (game: Game, plays: Play[]): ShownPlay[] =>
  plays.flatMap((play) => {
    const team = labelOf(game, play.team);
    return team ? [{ team, joker: play.joker, target: labelOf(game, play.target) }] : [];
  });

export function teamView(game: Game, id: string): TeamView {
  const team = game.teams.find((t) => t.id === id);
  if (!team) throw new Error(`Game ${game.code} has no team ${id}`);
  return {
    role: 'team',
    code: game.code,
    team: { ...label(team), score: team.score, jokers: team.jokers },
    stage: teamStage(game, game.phase, team),
  };
}

function teamStage(game: Game, phase: Phase, team: Team): TeamStage {
  const { settings } = game;
  switch (phase.name) {
    case 'lobby':
      return { name: 'lobby', teams: game.teams.length };
    case 'intro':
      return { name: 'intro', where: whereIs(game, phase.round) };
    case 'joker': {
      const { round, index, plays, deadline } = phase;
      const played = plays.find((play) => play.team === team.id);
      const others = game.teams.filter((other) => other.id !== team.id);
      const targets = (joker: 'thief' | 'block') =>
        others.map((other) => ({ ...label(other), taken: isTaken(plays, joker, other.id) }));
      return {
        name: 'joker',
        where: whereIs(game, round, index),
        q: questionKey(round, index),
        deadline,
        seconds: settings.jokerSeconds,
        played: played
          ? { joker: played.joker, target: labelOf(game, played.target) }
          : null,
        canPlay: canPlay(game.teams, plays, team),
        targets: { thief: targets('thief'), block: targets('block') },
      };
    }
    case 'answer': {
      const { round, index, plays, answers, deadline } = phase;
      return {
        name: 'answer',
        where: whereIs(game, round, index),
        question: openQuestion(game, round, index),
        deadline,
        seconds: settings.answerSeconds,
        removed: hasFifty(plays, team.id) ? questionAt(game, round, index).removes : [],
        joker: plays.find((play) => play.team === team.id)?.joker ?? null,
        blockedBy: labelOf(game, blockOn(plays, team.id)?.team),
        locked: answers.find((answer) => answer.team === team.id)?.choice ?? null,
      };
    }
    case 'reveal': {
      const { round, index, plays, answers, results } = phase;
      const result = results[team.id];
      const own = plays.find((play) => play.team === team.id);
      return {
        name: 'reveal',
        where: whereIs(game, round, index),
        question: openQuestion(game, round, index),
        correct: questionAt(game, round, index).correct,
        choice: answers.find((answer) => answer.team === team.id)?.choice ?? null,
        result: {
          right: result?.right ?? null,
          place: result?.place ?? null,
          earned: result?.earned ?? 0,
          stolen: result?.stolen ?? 0,
          gained: result?.gained ?? 0,
          doubled: own?.joker === 'double',
          stolenBy: labelOf(game, result?.stolenBy),
          stolenFrom: own?.joker === 'thief' ? labelOf(game, own.target) : null,
          blockedBy: labelOf(game, result?.blockedBy),
        },
        place: placeOf(game, team),
      };
    }
    case 'scores':
      return {
        name: 'scores',
        where: whereIs(game, phase.round),
        place: placeOf(game, team),
        teams: game.teams.length,
      };
    case 'speed': {
      const { round, runs, finished, deadline } = phase;
      const run = runs[team.id];
      const playing = run !== undefined && run.ms === null;
      return {
        name: 'speed',
        where: whereIs(game, round, playing ? run.index : 0),
        question: playing ? openQuestion(game, round, run.index) : null,
        tried: run?.tried ?? [],
        waitUntil: run?.waitUntil ?? 0,
        waitSeconds: settings.speedWaitSeconds,
        deadline,
        seconds: settings.speedLimitSeconds,
        finished: finishedAt(finished, team.id),
      };
    }
    case 'speedResults':
      return {
        name: 'speedResults',
        where: whereIs(game, phase.round),
        finished: finishedAt(phase.finished, team.id),
        won: phase.won[team.id] ?? null,
      };
    case 'final': {
      const place = placeOf(game, team);
      return {
        name: 'final',
        place,
        teams: game.teams.length,
        shared: standings(game.teams).filter((s) => s.place === place).length > 1,
      };
    }
  }
}

function roomStage(game: Game): RoomStage {
  const { phase, settings } = game;
  switch (phase.name) {
    case 'lobby':
      return {
        name: 'lobby',
        teams: game.teams.map((team) => ({ ...label(team), people: team.people })),
      };
    case 'intro':
      return {
        name: 'intro',
        where: whereIs(game, phase.round),
        waitSeconds: settings.speedWaitSeconds,
      };
    case 'joker':
      // Who is ready, not what they chose: the thief's target shouldn't see it coming.
      return {
        name: 'joker',
        where: whereIs(game, phase.round, phase.index),
        deadline: phase.deadline,
        seconds: settings.jokerSeconds,
        teams: game.teams.map((team) => ({
          ...label(team),
          ready: !canPlay(game.teams, phase.plays, team),
        })),
      };
    case 'answer':
      return {
        name: 'answer',
        where: whereIs(game, phase.round, phase.index),
        question: openQuestion(game, phase.round, phase.index),
        deadline: phase.deadline,
        seconds: settings.answerSeconds,
        plays: shownPlays(game, phase.plays),
        teams: game.teams.map((team) => ({
          ...label(team),
          answered: phase.answers.some((answer) => answer.team === team.id),
          blocked: blockOn(phase.plays, team.id) !== undefined,
        })),
      };
    case 'reveal': {
      const { round, index, plays, answers, results } = phase;
      const { correct, fact } = questionAt(game, round, index);
      return {
        name: 'reveal',
        where: whereIs(game, round, index),
        question: openQuestion(game, round, index),
        correct,
        fact: fact ?? null,
        plays: shownPlays(game, plays).map((play) =>
          play.joker === 'thief' ? { ...play, stolen: results[play.team.id]?.stolen ?? 0 } : play,
        ),
        answers: answers.flatMap(({ team: id, choice, ms }) => {
          const team = labelOf(game, id);
          const earned = results[id]?.earned ?? 0;
          return team ? [{ team, choice, ms, right: choice === correct, earned }] : [];
        }),
        standings: places(game).map((team) => ({
          ...team,
          gained: results[team.id]?.gained ?? 0,
        })),
      };
    }
    case 'scores':
      return { name: 'scores', where: whereIs(game, phase.round), standings: places(game) };
    case 'speed':
      return {
        name: 'speed',
        where: whereIs(game, phase.round),
        deadline: phase.deadline,
        seconds: settings.speedLimitSeconds,
        teams: game.teams.map((team) => ({
          ...label(team),
          done: phase.runs[team.id]?.index ?? 0,
          finished: finishedAt(phase.finished, team.id),
        })),
      };
    case 'speedResults':
      return {
        name: 'speedResults',
        where: whereIs(game, phase.round),
        finished: phase.finished.flatMap((id) => {
          const team = labelOf(game, id);
          const won = phase.won[id];
          const ms = phase.runs[id]?.ms ?? 0;
          return team && won ? [{ ...team, won, ms }] : [];
        }),
      };
    case 'final':
      return { name: 'final', standings: places(game) };
  }
}

export const screenView = (game: Game, joinUrl: string): ScreenView => ({
  role: 'screen',
  code: game.code,
  joinUrl,
  stage: roomStage(game),
});

/** `here` holds the ids of the teams whose phones are connected now. */
export const hostView = (game: Game, joinUrl: string, here: ReadonlySet<string>): HostView => ({
  role: 'host',
  code: game.code,
  joinUrl,
  step: game.step,
  stage: roomStage(game),
  teams: game.teams.map((team) => ({
    ...label(team),
    people: team.people,
    here: here.has(team.id),
  })),
});
