// What each screen is told. Everything a phone, the shared display or the remote receives about a
// game is built here, so this is the one place a secret could get out:
// - no question while jokers are being picked, to anyone;
// - no word of who played which joker before the reveal, except to a team that is blocked. A team
//   that knew it was being stolen from would get the question wrong on purpose;
// - no right answer before the reveal, not even to the display that runs the game, as whoever
//   started it there may be playing too;
// - no picture or clip to a phone or the remote, ever, and none to a display before its question
//   opens. Its address is made up for the game and says nothing, and until the reveal neither does
//   anything beside it: who made it can give away what it is.
import { blockOn, canPlay, hasFifty, isTaken } from './jokers.ts';
import { questionAt, secondsFor, waitedFor } from './engine.ts';
import { standings } from './scoring.ts';
import type { SetLabel } from './sets.ts';
import type { RoundPlan } from './settings.ts';
import {
  type Game,
  type Hand,
  type Joker,
  type Media,
  type MediaKind,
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

/** The clock of the phase the game is in. The game moves on by itself when it runs out. */
export interface Clock {
  deadline: number;
  /** How long it is in all. */
  seconds: number;
  /** When the game was paused, if it is. The clock stands still at that moment. */
  stoppedAt: number | null;
}

/** A team as the room sees it, always up to date: on the scoreboard from the lobby to the end. */
export interface LiveTeam extends TeamLabel {
  people: number;
  /** Whether its phone is connected now. */
  here: boolean;
  place: number;
  score: number;
  /** What it has just got: for a question at the reveal, or for the whole round after it. */
  gained: number | null;
  /** What it has done in this phase. Never whether it was right, nor anything about a joker:
   * a team that has played one and a team that keeps its own are both just ready. */
  status: 'ready' | 'answered' | 'finished' | null;
  /** In a speed round: how many it has got right. */
  done: number;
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
  /** What a thief came away with. */
  stolen?: number;
}

export interface OpenQuestion {
  q: string;
  text: string;
  category: string;
  choices: string[];
}

/** A picture or a clip, for the shared display to load. */
export interface ShownMedia {
  kind: MediaKind;
  /** Its address on this server. See server/media.ts. */
  src: string;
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
  | { name: 'countdown'; where: Where }
  | {
      name: 'joker';
      where: Where;
      q: string;
      played: { joker: Joker; target: TeamLabel | null } | null;
      canPlay: boolean;
      targets: Record<'thief' | 'block', Target[]>;
    }
  | { name: 'cue'; where: Where }
  | {
      name: 'answer';
      where: Where;
      question: OpenQuestion;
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
      waitUntil: number;
      waitSeconds: number;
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
  /** Sent back with "ready", so that it can't count for a later screen. */
  step: number;
  clock: Clock | null;
  /** Whether this team has said it's ready, and how many others the game is waiting for. null when
   * the game doesn't ask. */
  ready: { said: boolean; others: number } | null;
  stage: TeamStage;
}

/** What the whole room may see. Everything about the teams is in LiveTeam, beside it. */
export type RoomStage =
  | { name: 'lobby' }
  | { name: 'intro'; where: Where }
  | { name: 'countdown'; where: Where }
  | { name: 'joker'; where: Where }
  /** The question opens as soon as the display says it has this. Without it, it only waits. */
  | { name: 'cue'; where: Where; media: ShownMedia | null }
  | { name: 'answer'; where: Where; question: OpenQuestion; media: ShownMedia | null }
  | {
      name: 'reveal';
      where: Where;
      question: OpenQuestion;
      media: ShownMedia | null;
      /** Who made the picture or the clip, if its licence wants that said. */
      credit: string | null;
      correct: number;
      fact: string | null;
      plays: ShownPlay[];
      /** In the order they came in. */
      answers: ShownAnswer[];
    }
  | { name: 'scores'; where: Where }
  | { name: 'speed'; where: Where }
  | {
      name: 'speedResults';
      where: Where;
      /** In the order they finished. */
      finished: (TeamLabel & { won: Hand; ms: number })[];
    }
  | { name: 'final' };

interface RoomView {
  code: string;
  /** What this quiz is called. Phones see it too, so people know they're in the right room. */
  name: string;
  /** Which questions it's about. null when it's about everything. */
  set: SetLabel | null;
  joinUrl: string;
  /** Sent back with "next", so a double tap can't skip a screen. */
  step: number;
  clock: Clock | null;
  stage: RoomStage;
  /** Best first. In the lobby, in the order they came. */
  teams: LiveTeam[];
}

/** The shared display. It runs the game if it holds the key, and otherwise only watches. */
export interface ScreenView extends RoomView {
  role: 'screen';
  runs: boolean;
}

/** The optional remote control. */
export interface HostView extends RoomView {
  role: 'host';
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
    // A speed round has spare questions, which nobody needs to know of.
    questions:
      plan.kind === 'speed'
        ? game.settings.questionsPerSpeedRound
        : (game.rounds[round]?.questions.length ?? 0),
  };
}

function openQuestion(game: Game, round: number, index: number): OpenQuestion {
  const { text, category, choices } = questionAt(game, round, index);
  return { q: questionKey(round, index), text, category, choices };
}

export const mediaAddress = (code: string, key: string) => `/media/${code}/${key}`;

function shownMedia(game: Game, round: number, index: number): ShownMedia | null {
  const { media } = questionAt(game, round, index);
  return media ? { kind: media.kind, src: mediaAddress(game.code, media.key) } : null;
}

/** What a display may load from this address now: the question it belongs to has to be open. */
export function openMedia(game: Game, key: string): Media | null {
  const { phase } = game;
  if (phase.name !== 'cue' && phase.name !== 'answer' && phase.name !== 'reveal') return null;
  const { media } = questionAt(game, phase.round, phase.index);
  return media?.key === key ? media : null;
}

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

const clockOf = ({ phase, settings, pausedAt }: Game): Clock | null =>
  'deadline' in phase
    ? {
        deadline: phase.deadline,
        seconds: secondsFor(phase.name, settings),
        stoppedAt: pausedAt,
      }
    : null;

export function teamView(game: Game, id: string): TeamView {
  const team = game.teams.find((t) => t.id === id);
  if (!team) throw new Error(`Game ${game.code} has no team ${id}`);
  return {
    role: 'team',
    code: game.code,
    team: { ...label(team), score: team.score, jokers: team.jokers },
    step: game.step,
    clock: clockOf(game),
    ready: readyOf(game, id),
    stage: teamStage(game, game.phase, team),
  };
}

function readyOf(game: Game, id: string): TeamView['ready'] {
  if (!('ready' in game.phase)) return null;
  const waiting = waitedFor(game) ?? [];
  return {
    said: !waiting.includes(id),
    others: waiting.filter((other) => other !== id).length,
  };
}

function teamStage(game: Game, phase: Phase, team: Team): TeamStage {
  const { settings } = game;
  switch (phase.name) {
    case 'lobby':
      return { name: 'lobby', teams: game.teams.length };
    case 'intro':
    case 'countdown':
      return { name: phase.name, where: whereIs(game, phase.round) };
    case 'joker': {
      const { round, index, plays } = phase;
      const played = plays.find((play) => play.team === team.id);
      const others = game.teams.filter((other) => other.id !== team.id);
      const targets = (joker: 'thief' | 'block') =>
        others.map((other) => ({ ...label(other), taken: isTaken(plays, joker, other.id) }));
      return {
        name: 'joker',
        where: whereIs(game, round, index),
        q: questionKey(round, index),
        played: played
          ? { joker: played.joker, target: labelOf(game, played.target) }
          : null,
        canPlay: canPlay(game.teams, plays, team),
        targets: { thief: targets('thief'), block: targets('block') },
      };
    }
    case 'cue':
      return { name: 'cue', where: whereIs(game, phase.round, phase.index) };
    case 'answer': {
      const { round, index, plays, answers } = phase;
      return {
        name: 'answer',
        where: whereIs(game, round, index),
        question: openQuestion(game, round, index),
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
      const { round, runs, finished } = phase;
      const run = runs[team.id];
      const playing = run !== undefined && run.ms === null;
      return {
        name: 'speed',
        where: whereIs(game, round, playing ? run.right : 0),
        question: playing ? openQuestion(game, round, run.index) : null,
        waitUntil: run?.waitUntil ?? 0,
        waitSeconds: settings.speedWaitSeconds,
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

/** `media`: whether this screen gets the picture or the clip, and whether it gets it early. */
function roomStage(game: Game, media: 'early' | 'open' | 'never'): RoomStage {
  const { phase } = game;
  switch (phase.name) {
    case 'lobby':
    case 'final':
      return { name: phase.name };
    case 'intro':
    case 'countdown':
    case 'scores':
    case 'speed':
      return { name: phase.name, where: whereIs(game, phase.round) };
    case 'joker':
      return { name: 'joker', where: whereIs(game, phase.round, phase.index) };
    case 'cue':
      return {
        name: 'cue',
        where: whereIs(game, phase.round, phase.index),
        media: media === 'early' ? shownMedia(game, phase.round, phase.index) : null,
      };
    case 'answer':
      return {
        name: 'answer',
        where: whereIs(game, phase.round, phase.index),
        question: openQuestion(game, phase.round, phase.index),
        media: media === 'never' ? null : shownMedia(game, phase.round, phase.index),
      };
    case 'reveal': {
      const { round, index, plays, answers, results } = phase;
      const { correct, fact, media: made } = questionAt(game, round, index);
      return {
        name: 'reveal',
        where: whereIs(game, round, index),
        question: openQuestion(game, round, index),
        media: media === 'never' ? null : shownMedia(game, round, index),
        credit: made?.credit ?? null,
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
      };
    }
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
  }
}

function statusOf(game: Game, team: string): LiveTeam['status'] {
  const { phase } = game;
  if ('ready' in phase) return waitedFor(game)?.includes(team) ? null : 'ready';
  if (phase.name === 'answer') {
    return phase.answers.some((answer) => answer.team === team) ? 'answered' : null;
  }
  return phase.name === 'speed' && phase.finished.includes(team) ? 'finished' : null;
}

function gainedBy({ phase }: Game, team: Team): number | null {
  if (phase.name === 'reveal') return phase.results[team.id]?.gained ?? 0;
  if (phase.name === 'scores' || phase.name === 'final') return team.score - team.roundStart;
  return null;
}

const liveTeams = (game: Game, here: ReadonlySet<string>): LiveTeam[] =>
  standings(game.teams).flatMap(({ team: id, place, score }) => {
    const team = game.teams.find((t) => t.id === id);
    if (!team) return [];
    return [
      {
        ...label(team),
        people: team.people,
        here: here.has(id),
        place,
        score,
        gained: gainedBy(game, team),
        status: statusOf(game, id),
        done: game.phase.name === 'speed' ? (game.phase.runs[id]?.right ?? 0) : 0,
      },
    ];
  });

/** `here` holds the ids of the teams whose phones are connected now. */
const roomView = (
  game: Game,
  joinUrl: string,
  here: ReadonlySet<string>,
  media: Parameters<typeof roomStage>[1],
): RoomView => ({
  code: game.code,
  name: game.name,
  set: game.set,
  joinUrl,
  step: game.step,
  clock: clockOf(game),
  stage: roomStage(game, media),
  teams: liveTeams(game, here),
});

/**
 * `leads`: this is a display the room is looking at, so a question with a picture or a clip waits for
 * it. Anyone with the code can open another to watch, and that one gets nothing early.
 */
export const screenView = (
  game: Game,
  joinUrl: string,
  here: ReadonlySet<string>,
  runs: boolean,
  leads = runs,
): ScreenView => ({
  role: 'screen',
  runs,
  ...roomView(game, joinUrl, here, leads ? 'early' : 'open'),
});

export const hostView = (
  game: Game,
  joinUrl: string,
  here: ReadonlySet<string>,
): HostView => ({ role: 'host', ...roomView(game, joinUrl, here, 'never') });
