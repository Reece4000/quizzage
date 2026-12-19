// The rules of a game, as one pure function: the state and an event in, the new state out.
// The server feeds it live events and writes each one it records to the log; feeding the same log
// through it again gives the same game.
import {
  addHands,
  blockOn,
  canPlay,
  hasFifty,
  isTaken,
  jokersWon,
  needsTarget,
} from './jokers.ts';
import { scoreQuestion } from './scoring.ts';
import { newTeam } from './teams.ts';
import {
  type Answer,
  type AnswerOutcome,
  type CreatedEvent,
  type EventBody,
  type Game,
  type GameEvent,
  type Outcome,
  type Phase,
  type Question,
  questionKey,
  type Run,
  type Stamp,
  type Timed,
  type TimedPhase,
} from './types.ts';

export interface Step {
  game: Game;
  outcome: Outcome;
  /** Whether it belongs in the log. When false, nothing has changed. */
  record: boolean;
  /** For an answer sent twice: the number the first one got. */
  seq?: number;
}

type Of<T extends EventBody['type']> = Extract<GameEvent, { type: T }>;

export function createGame(event: CreatedEvent): Game {
  return {
    code: event.code,
    createdAt: event.at,
    settings: event.settings,
    rounds: event.rounds,
    teams: [],
    phase: { name: 'lobby' },
    step: 0,
    pausedAt: null,
    taps: {},
    seq: event.seq,
    at: event.at,
  };
}

export function step(game: Game, event: GameEvent): Step {
  switch (event.type) {
    case 'joined':
      return joined(game, event);
    case 'next':
      return moveOn(game, event);
    case 'timeup':
      return timeUp(game, event);
    case 'joker':
      return jokerPlayed(game, event);
    case 'answer':
      return answered(game, event);
    case 'removed':
      return removed(game, event);
    case 'paused':
      return paused(game, event);
    case 'unpaused':
      return unpaused(game, event);
    case 'restarted':
      return restarted(game, event);
  }
}

const same = (game: Game, outcome: Outcome): Step => ({ game, outcome, record: false });

const changed = (game: Game, event: Stamp, outcome: Outcome = 'ok'): Step => ({
  game: { ...game, seq: event.seq, at: event.at },
  outcome,
  record: true,
});

type Untimed<P> = P extends Timed ? Omit<P, keyof Timed> : never;

/** How long the game stays on each phase before it moves on by itself. */
export function secondsFor(name: TimedPhase['name'], settings: Game['settings']): number {
  switch (name) {
    case 'intro':
      return settings.introSeconds;
    case 'joker':
      return settings.jokerSeconds;
    case 'answer':
      return settings.answerSeconds;
    case 'reveal':
      return settings.revealSeconds;
    case 'scores':
      return settings.scoresSeconds;
    case 'speed':
      return settings.speedLimitSeconds;
    case 'speedResults':
      return settings.speedResultsSeconds;
  }
}

const timed = <P extends Untimed<TimedPhase>>(game: Game, phase: P, at: number): P & Timed => ({
  ...phase,
  startedAt: at,
  deadline: at + secondsFor(phase.name, game.settings) * 1000,
});

const enter = (game: Game, phase: Phase): Game => ({
  ...game,
  phase,
  step: game.step + 1,
  // Moving on by hand also ends a pause.
  pausedAt: null,
});

export function questionAt(game: Game, round: number, index: number): Question {
  const question = game.rounds[round]?.questions[index];
  if (!question) throw new Error(`Game ${game.code} has no question ${questionKey(round, index)}`);
  return question;
}

const teamById = (game: Game, id: string) => game.teams.find((team) => team.id === id);

// Joining -------------------------------------------------------------------------------------

function joined(game: Game, event: Of<'joined'>): Step {
  if (game.teams.some((team) => team.tokenHash === event.tokenHash)) return same(game, 'ok');
  if (game.teams.length >= game.settings.maxTeams) return same(game, 'full');
  const { team: id, name, people, tokenHash } = event;
  if (!Number.isInteger(people) || people < 1 || people > game.settings.maxTeamSize) {
    return same(game, 'ignored');
  }
  const team = newTeam(game.teams, { id, name, people, tokenHash }, game.settings);
  const { phase } = game;
  return changed(
    {
      ...game,
      teams: [...game.teams, team],
      phase:
        phase.name === 'speed' ? { ...phase, runs: { ...phase.runs, [id]: newRun() } } : phase,
    },
    event,
  );
}

// Moving on -----------------------------------------------------------------------------------

function moveOn(game: Game, event: Of<'next'>): Step {
  // A second tap on the same button, or one that crossed with the clock, does nothing.
  if (event.step !== game.step) return same(game, 'ignored');
  if (game.teams.length === 0) return same(game, 'no-teams');
  const after = next(game, event.at);
  return after === game ? same(game, 'ignored') : changed(after, event);
}

function timeUp(game: Game, event: Of<'timeup'>): Step {
  const { phase } = game;
  const due = 'deadline' in phase && event.step === game.step && event.at >= phase.deadline;
  return due && game.pausedAt === null
    ? changed(next(game, event.at), event)
    : same(game, 'ignored');
}

function next(game: Game, at: number): Game {
  const { phase } = game;
  switch (phase.name) {
    case 'final':
      return game;
    case 'lobby':
      return startRound(game, 0, at);
    case 'intro':
      return game.rounds[phase.round]?.kind === 'speed'
        ? startSpeedRound(game, phase.round, at)
        : startQuestion(game, phase.round, 0, at);
    case 'joker':
      return openAnswers(game, phase, at);
    case 'answer':
      return reveal(game, phase, at);
    case 'reveal': {
      const { round, index } = phase;
      const last = index + 1 >= (game.rounds[round]?.questions.length ?? 0);
      if (!last) return startQuestion(game, round, index + 1, at);
      return isLastRound(game, round)
        ? enter(game, { name: 'final' })
        : enter(game, timed(game, { name: 'scores', round }, at));
    }
    case 'speed':
      return endSpeedRound(game, phase, at);
    case 'scores':
    case 'speedResults':
      return isLastRound(game, phase.round)
        ? enter(game, { name: 'final' })
        : startRound(game, phase.round + 1, at);
  }
}

function startRound(game: Game, round: number, at: number): Game {
  const teams = game.teams.map((team) => ({ ...team, roundStart: team.score }));
  return enter({ ...game, teams }, timed(game, { name: 'intro', round }, at));
}

const isLastRound = (game: Game, round: number) => round + 1 >= game.rounds.length;

// A question ----------------------------------------------------------------------------------

type JokerPhase = Extract<Phase, { name: 'joker' }>;
type AnswerPhase = Extract<Phase, { name: 'answer' }>;
type SpeedPhase = Extract<Phase, { name: 'speed' }>;

function startQuestion(before: Game, round: number, index: number, at: number): Game {
  const game = { ...before, taps: {} };
  const phase: JokerPhase = timed(game, { name: 'joker', round, index, plays: [] }, at);
  // No countdown for nothing: once every joker is spent, go straight to the question.
  return jokersDone(game, phase) ? openAnswers(game, phase, at) : enter(game, phase);
}

/** Nobody is left who could still play one. */
const jokersDone = (game: Game, phase: JokerPhase) =>
  game.teams.length > 0 && !game.teams.some((team) => canPlay(game.teams, phase.plays, team));

function jokerPlayed(game: Game, event: Of<'joker'>): Step {
  const { phase } = game;
  const team = teamById(game, event.team);
  if (!team) return same(game, 'ignored');
  if (!('plays' in phase) || event.q !== questionKey(phase.round, phase.index)) {
    return same(game, 'too-late');
  }
  const before = phase.plays.find((play) => play.team === team.id);
  if (before) {
    const again = before.joker === event.joker && before.target === event.target;
    return same(game, again ? 'played' : 'already');
  }
  if (phase.name !== 'joker') return same(game, 'too-late');
  if (game.pausedAt !== null) return same(game, 'paused');
  if (event.at >= phase.deadline) return same(game, 'too-late');
  if (team.jokers[event.joker] < 1) return same(game, 'spent');
  if (needsTarget(event.joker)) {
    const target = teamById(game, event.target ?? '');
    if (!target || target === team) return same(game, 'no-target');
    if (isTaken(phase.plays, event.joker, target.id)) return same(game, 'taken');
  } else if (event.target !== undefined) {
    return same(game, 'no-target');
  }

  const play = {
    team: team.id,
    joker: event.joker,
    ...(event.target !== undefined && { target: event.target }),
  };
  const played: JokerPhase = { ...phase, plays: [...phase.plays, play] };
  const after: Game = {
    ...game,
    phase: played,
    // Played is spent, whatever comes of it.
    teams: game.teams.map((t) =>
      t === team
        ? { ...t, jokers: { ...t.jokers, [event.joker]: t.jokers[event.joker] - 1 } }
        : t,
    ),
  };
  const done = game.settings.endEarly && jokersDone(after, played);
  return changed(done ? openAnswers(after, played, event.at) : after, event, 'played');
}

function openAnswers(game: Game, { round, index, plays }: JokerPhase, at: number): Game {
  const phase: AnswerPhase = timed(game, { name: 'answer', round, index, plays, answers: [] }, at);
  const open = enter(game, phase);
  // Every team blocked: there is nobody to wait for.
  return allAnswered(game, phase) ? reveal(open, phase, at) : open;
}

/** Every team that can answer has. */
const allAnswered = (game: Game, phase: AnswerPhase) =>
  game.teams.length > 0 &&
  game.teams.every(
    (team) =>
      blockOn(phase.plays, team.id) !== undefined ||
      phase.answers.some((answer) => answer.team === team.id),
  );

function answered(game: Game, event: Of<'answer'>): Step {
  const team = teamById(game, event.team);
  if (!team) return same(game, 'ignored');
  const tap = `${team.id} ${event.tap}`;
  const before = game.taps[tap];
  if (before) return { game, outcome: before.outcome, seq: before.seq, record: false };

  const where = compareToNow(game, team.id, event.q);
  if (where === 'never' || !Number.isInteger(event.choice) || event.choice < 0 || event.choice > 3) {
    return same(game, 'ignored');
  }
  const { phase } = game;
  const noted = (outcome: AnswerOutcome, after: Game = game): Step =>
    changed(
      { ...after, taps: { ...after.taps, [tap]: { outcome, seq: event.seq } } },
      event,
      outcome,
    );
  if (where === 'past') return noted('late');
  if (game.pausedAt !== null) return noted('paused');
  if (phase.name === 'speed') return speedAnswer(game, phase, team.id, event, noted);
  if (phase.name !== 'answer' || event.at >= phase.deadline) return noted('late');
  if (blockOn(phase.plays, team.id)) return noted('blocked');
  // The first tap is the team's answer. There is no changing it.
  const locked = phase.answers.find((answer) => answer.team === team.id);
  if (locked) return noted(locked.choice === event.choice ? 'locked' : 'already');
  const question = questionAt(game, phase.round, phase.index);
  if (hasFifty(phase.plays, team.id) && question.removes.includes(event.choice)) {
    return noted('removed');
  }
  const answer: Answer = {
    team: team.id,
    choice: event.choice,
    seq: event.seq,
    ms: event.at - phase.startedAt,
  };
  const taken: AnswerPhase = { ...phase, answers: [...phase.answers, answer] };
  const after = { ...game, phase: taken };
  const done = game.settings.endEarly && allAnswered(after, taken);
  return noted('locked', done ? reveal(after, taken, event.at) : after);
}

/** Whether a question is the one this team is on, one that is over, or one it hasn't been sent. */
function compareToNow(game: Game, team: string, q: string): 'now' | 'past' | 'never' {
  const match = /^(\d{1,3})\.(\d{1,3})$/.exec(q);
  if (!match) return 'never';
  const [round, index] = [Number(match[1]), Number(match[2])];
  if (!game.rounds[round]?.questions[index]) return 'never';
  const { phase } = game;
  if (phase.name === 'lobby') return 'never';
  if (phase.name === 'final') return 'past';
  if (phase.name === 'intro') return round < phase.round ? 'past' : 'never';
  if (round !== phase.round) return round < phase.round ? 'past' : 'never';
  if (phase.name === 'scores' || phase.name === 'speedResults') return 'past';
  const current = phase.name === 'speed' ? (phase.runs[team]?.index ?? 0) : phase.index;
  if (index < current) return 'past';
  if (index > current || phase.name === 'joker') return 'never';
  return phase.name === 'reveal' ? 'past' : 'now';
}

function reveal(game: Game, phase: AnswerPhase, at: number): Game {
  const { round, index, plays, answers } = phase;
  const { correct } = questionAt(game, round, index);
  const plan = game.settings.rounds[round];
  if (plan?.kind !== 'round') throw new Error(`Round ${round} has no scoring`);
  const { settings } = game;
  const results = scoreQuestion(game.teams, plays, answers, correct, plan.scoring, settings);
  const teams = game.teams.map((team) => ({
    ...team,
    score: team.score + (results[team.id]?.gained ?? 0),
  }));
  const shown = { name: 'reveal', round, index, plays, answers, results } as const;
  return enter({ ...game, teams }, timed(game, shown, at));
}

// A speed round -------------------------------------------------------------------------------

const newRun = (): Run => ({ index: 0, tried: [], waitUntil: 0, ms: null });

function startSpeedRound(game: Game, round: number, at: number): Game {
  const runs = Object.fromEntries(game.teams.map((team) => [team.id, newRun()]));
  const phase: SpeedPhase = timed(game, { name: 'speed', round, runs, finished: [] }, at);
  return enter({ ...game, taps: {} }, phase);
}

function speedAnswer(
  game: Game,
  phase: SpeedPhase,
  team: string,
  event: Of<'answer'>,
  noted: (outcome: AnswerOutcome, after?: Game) => Step,
): Step {
  const run = phase.runs[team];
  if (!run || run.ms !== null || event.at >= phase.deadline) return noted('late');
  if (run.tried.includes(event.choice)) return noted('tried');
  if (event.at < run.waitUntil) return noted('wait');

  const { correct } = questionAt(game, phase.round, run.index);
  const total = game.rounds[phase.round]?.questions.length ?? 0;
  if (event.choice !== correct) {
    const wrong: Run = {
      ...run,
      tried: [...run.tried, event.choice],
      waitUntil: event.at + game.settings.speedWaitSeconds * 1000,
    };
    return noted('wrong', { ...game, phase: withRun(phase, team, wrong) });
  }
  const index = run.index + 1;
  const ms = index >= total ? event.at - phase.startedAt : null;
  const moved = withRun(phase, team, { index, tried: [], waitUntil: 0, ms });
  if (ms === null) return noted('right', { ...game, phase: moved });

  // Events come one at a time, so even in the same millisecond one team is first.
  const after: SpeedPhase = { ...moved, finished: [...phase.finished, team] };
  const done = allFinished(game, after) && game.settings.endEarly;
  return noted(
    'right',
    done ? endSpeedRound(game, after, event.at) : { ...game, phase: after },
  );
}

const allFinished = (game: Game, phase: SpeedPhase) =>
  game.teams.length > 0 && game.teams.every((team) => phase.finished.includes(team.id));

const withRun = (phase: SpeedPhase, team: string, run: Run): SpeedPhase => ({
  ...phase,
  runs: { ...phase.runs, [team]: run },
});

/** Pays the finishing order in jokers, on top of what each team still holds. */
function endSpeedRound(game: Game, { round, runs, finished }: SpeedPhase, at: number): Game {
  const plan = game.settings.rounds[round];
  const pays = plan?.kind === 'speed' ? plan.jokers : [];
  const won = Object.fromEntries(
    finished.map((id, place) => {
      const hand = teamById(game, id)?.jokers ?? game.settings.startingJokers;
      return [id, jokersWon(hand, pays[place] ?? 0)];
    }),
  );
  const teams = game.teams.map((team) => {
    const extra = won[team.id];
    return extra ? { ...team, jokers: addHands(team.jokers, extra) } : team;
  });
  const shown = { name: 'speedResults', round, runs, finished, won } as const;
  return enter({ ...game, teams }, timed(game, shown, at));
}

// Taking a team out -----------------------------------------------------------------------------

/** As if it had never joined: what it played, and what was played on it, goes with it. */
function removed(game: Game, event: Of<'removed'>): Step {
  const { team: id, at } = event;
  if (!teamById(game, id)) return same(game, 'ignored');
  const without: Game = {
    ...game,
    teams: game.teams.filter((team) => team.id !== id),
    phase: phaseWithout(game.phase, id),
  };
  return changed(withoutWaiting(without, at), event);
}

const omit = <T>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));

function phaseWithout(phase: Phase, id: string): Phase {
  const other = (entry: { team: string; target?: string }) =>
    entry.team !== id && entry.target !== id;
  switch (phase.name) {
    case 'joker':
      return { ...phase, plays: phase.plays.filter(other) };
    case 'answer':
      return {
        ...phase,
        plays: phase.plays.filter(other),
        answers: phase.answers.filter(other),
      };
    case 'reveal':
      return {
        ...phase,
        plays: phase.plays.filter(other),
        answers: phase.answers.filter(other),
        results: omit(phase.results, id),
      };
    case 'speed':
      return {
        ...phase,
        runs: omit(phase.runs, id),
        finished: phase.finished.filter((team) => team !== id),
      };
    case 'speedResults':
      return {
        ...phase,
        runs: omit(phase.runs, id),
        finished: phase.finished.filter((team) => team !== id),
        won: omit(phase.won, id),
      };
    default:
      return phase;
  }
}

/** Moves on if the team that left was the last one being waited for. */
function withoutWaiting(game: Game, at: number): Game {
  const { phase } = game;
  if (!game.settings.endEarly || game.pausedAt !== null) return game;
  if (phase.name === 'joker' && jokersDone(game, phase)) return openAnswers(game, phase, at);
  if (phase.name === 'answer' && allAnswered(game, phase)) return reveal(game, phase, at);
  if (phase.name === 'speed' && allFinished(game, phase)) return endSpeedRound(game, phase, at);
  return game;
}

// Stopping the clock --------------------------------------------------------------------------

function paused(game: Game, event: Of<'paused'>): Step {
  if (game.pausedAt !== null || !('deadline' in game.phase)) return same(game, 'ignored');
  return changed({ ...game, pausedAt: event.at }, event);
}

function unpaused(game: Game, event: Of<'unpaused'>): Step {
  if (game.pausedAt === null) return same(game, 'ignored');
  const phase = later(game.phase, event.at - game.pausedAt);
  return changed(withoutWaiting({ ...game, phase, pausedAt: null }, event.at), event);
}

/** The clock carries on from the last thing in the log, so nobody loses the time it was down. */
function restarted(game: Game, event: Of<'restarted'>): Step {
  if (game.pausedAt !== null) return changed(game, event);
  return changed({ ...game, phase: later(game.phase, event.at - game.at) }, event);
}

/** A phase with all its times moved on by as long as the clock stood still. */
function later(phase: Phase, ms: number): Phase {
  if (!('deadline' in phase)) return phase;
  const moved = { ...phase, startedAt: phase.startedAt + ms, deadline: phase.deadline + ms };
  if (moved.name !== 'speed') return moved;
  const runs = Object.entries(moved.runs).map(([team, run]): [string, Run] => [
    team,
    { ...run, waitUntil: run.waitUntil && run.waitUntil + ms },
  ]);
  return { ...moved, runs: Object.fromEntries(runs) };
}
