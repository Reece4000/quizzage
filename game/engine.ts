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
import { DEFAULT_SETTINGS } from './settings.ts';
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
    name: event.name ?? '',
    set: event.set ?? null,
    createdAt: event.at,
    // A log from before a setting was added has no value for it.
    settings: { ...DEFAULT_SETTINGS, ...event.settings },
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
    case 'ready':
      return ready(game, event);
    case 'removed':
      return removed(game, event);
    case 'shown':
      return nowShown(game, event);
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
    case 'countdown':
      return settings.countdownSeconds;
    case 'joker':
      return settings.jokerSeconds;
    case 'cue':
      return settings.cueSeconds;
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
  const { kind, questions = [] } = game.rounds[round] ?? {};
  const question = questions[kind === 'speed' ? index % questions.length : index];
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
        ? enter(game, timed(game, { name: 'countdown', round: phase.round }, at))
        : startQuestion(game, phase.round, 0, at);
    case 'countdown':
      return startSpeedRound(game, phase.round, at);
    case 'joker':
      return openQuestion(game, phase, at);
    case 'cue':
      return openAnswers(game, phase, at);
    case 'answer':
      return reveal(game, phase, at);
    case 'reveal': {
      const { round, index } = phase;
      const last = index + 1 >= (game.rounds[round]?.questions.length ?? 0);
      if (!last) return startQuestion(game, round, index + 1, at);
      return isLastRound(game, round)
        ? enter(game, { name: 'final' })
        : enter(game, timed(game, { name: 'scores', round, ready: [] }, at));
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
  return enter({ ...game, teams }, timed(game, { name: 'intro', round, ready: [] }, at));
}

/** The teams that can still do something in this phase. null when it isn't up to them. */
export function waitedFor(game: Game): string[] | null {
  const { phase, teams } = game;
  const still = (test: (id: string) => boolean) => teams.map(({ id }) => id).filter(test);
  switch (phase.name) {
    case 'joker':
      return teams
        .filter((team) => !phase.ready.includes(team.id) && canPlay(teams, phase.plays, team))
        .map(({ id }) => id);
    case 'answer':
      return still(
        (id) => !blockOn(phase.plays, id) && !phase.answers.some((answer) => answer.team === id),
      );
    case 'speed':
      return still((id) => !phase.finished.includes(id));
    case 'intro':
    case 'reveal':
    case 'scores':
    case 'speedResults':
      return still((id) => !phase.ready.includes(id));
    default:
      return null;
  }
}

/** With no teams at all there is nobody to be done, and the clock runs. */
const allDone = (game: Game) => game.teams.length > 0 && waitedFor(game)?.length === 0;

/** Nobody sits waiting for a clock: when the last team is done, the game moves on. */
const onceDone = (game: Game, at: number): Game =>
  game.settings.endEarly && game.pausedAt === null && allDone(game) ? next(game, at) : game;

function ready(game: Game, event: Of<'ready'>): Step {
  const { phase } = game;
  if (event.step !== game.step || game.pausedAt !== null || !('ready' in phase)) {
    return same(game, 'ignored');
  }
  if (!teamById(game, event.team) || phase.ready.includes(event.team)) return same(game, 'ignored');
  const after = { ...game, phase: { ...phase, ready: [...phase.ready, event.team] } };
  return changed(onceDone(after, event.at), event);
}

const isLastRound = (game: Game, round: number) => round + 1 >= game.rounds.length;

// A question ----------------------------------------------------------------------------------

type JokerPhase = Extract<Phase, { name: 'joker' }>;
type CuePhase = Extract<Phase, { name: 'cue' }>;
type AnswerPhase = Extract<Phase, { name: 'answer' }>;
type SpeedPhase = Extract<Phase, { name: 'speed' }>;

function startQuestion(before: Game, round: number, index: number, at: number): Game {
  const game = { ...before, taps: {} };
  const phase: JokerPhase = timed(game, { name: 'joker', round, index, plays: [], ready: [] }, at);
  // No countdown for nothing: once every joker is spent, go straight to the question.
  const open = enter(game, phase);
  return allDone(open) ? openQuestion(game, phase, at) : open;
}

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
  return changed(onceDone(after, event.at), event, 'played');
}

/** Speed counts, so nobody's clock runs while the display is still loading what they are to see. */
function openQuestion(game: Game, phase: JokerPhase, at: number): Game {
  const { round, index, plays } = phase;
  if (!questionAt(game, round, index).media) return openAnswers(game, phase, at);
  return enter(game, timed(game, { name: 'cue', round, index, plays }, at));
}

function nowShown(game: Game, event: Of<'shown'>): Step {
  const { phase } = game;
  if (phase.name !== 'cue' || event.step !== game.step || game.pausedAt !== null) {
    return same(game, 'ignored');
  }
  return changed(openAnswers(game, phase, event.at), event);
}

function openAnswers(
  game: Game,
  { round, index, plays }: JokerPhase | CuePhase,
  at: number,
): Game {
  const phase: AnswerPhase = timed(game, { name: 'answer', round, index, plays, answers: [] }, at);
  const open = enter(game, phase);
  // Every team blocked: there is nobody to wait for.
  return allDone(open) ? reveal(open, phase, at) : open;
}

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
  return noted('locked', onceDone({ ...game, phase: taken }, event.at));
}

/** Whether a question is the one this team is on, one that is over, or one it hasn't been sent. */
function compareToNow(game: Game, team: string, q: string): 'now' | 'past' | 'never' {
  const match = /^(\d{1,3})\.(\d{1,3})$/.exec(q);
  if (!match) return 'never';
  const [round, index] = [Number(match[1]), Number(match[2])];
  const asked = game.rounds[round];
  if (!asked || (asked.kind !== 'speed' && !asked.questions[index])) return 'never';
  const { phase } = game;
  if (phase.name === 'lobby') return 'never';
  if (phase.name === 'final') return 'past';
  if (phase.name === 'intro' || phase.name === 'countdown') {
    return round < phase.round ? 'past' : 'never';
  }
  if (round !== phase.round) return round < phase.round ? 'past' : 'never';
  if (phase.name === 'scores' || phase.name === 'speedResults') return 'past';
  const current = phase.name === 'speed' ? (phase.runs[team]?.index ?? 0) : phase.index;
  if (index < current) return 'past';
  if (index > current || phase.name === 'joker' || phase.name === 'cue') return 'never';
  return phase.name === 'reveal' ? 'past' : 'now';
}

function reveal(game: Game, phase: AnswerPhase, at: number): Game {
  const { round, index, plays, answers } = phase;
  const { correct } = questionAt(game, round, index);
  const plan = game.settings.rounds[round];
  if (!plan || plan.kind === 'speed') throw new Error(`Round ${round} has no scoring`);
  const { settings } = game;
  const results = scoreQuestion(game.teams, plays, answers, correct, plan.scoring, settings);
  const teams = game.teams.map((team) => ({
    ...team,
    score: team.score + (results[team.id]?.gained ?? 0),
  }));
  const shown = { round, index, plays, answers, results, ready: [] };
  return enter({ ...game, teams }, timed(game, { name: 'reveal', ...shown }, at));
}

// A speed round -------------------------------------------------------------------------------

const newRun = (): Run => ({ index: 0, right: 0, waitUntil: 0, ms: null });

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
  if (event.at < run.waitUntil) return noted('wait');

  // Right or wrong, the next question comes at once. It takes enough right ones to finish.
  const index = run.index + 1;
  if (event.choice !== questionAt(game, phase.round, run.index).correct) {
    const waitUntil = event.at + game.settings.speedWaitSeconds * 1000;
    return noted('wrong', { ...game, phase: withRun(phase, team, { ...run, index, waitUntil }) });
  }
  const right = run.right + 1;
  const ms = right >= game.settings.questionsPerSpeedRound ? event.at - phase.startedAt : null;
  const moved = withRun(phase, team, { index, right, waitUntil: 0, ms });
  if (ms === null) return noted('right', { ...game, phase: moved });

  // Events come one at a time, so even in the same millisecond one team is first.
  const after: SpeedPhase = { ...moved, finished: [...phase.finished, team] };
  return noted('right', onceDone({ ...game, phase: after }, event.at));
}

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
  const shown = { round, runs, finished, won, ready: [] };
  return enter({ ...game, teams }, timed(game, { name: 'speedResults', ...shown }, at));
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
  return changed(onceDone(without, at), event);
}

const omit = <T>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));

function phaseWithout(phase: Phase, id: string): Phase {
  const other = (entry: { team: string; target?: string }) =>
    entry.team !== id && entry.target !== id;
  const still = 'ready' in phase ? phase.ready.filter((team) => team !== id) : [];
  switch (phase.name) {
    case 'intro':
    case 'scores':
      return { ...phase, ready: still };
    case 'joker':
      return { ...phase, plays: phase.plays.filter(other), ready: still };
    case 'cue':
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
        ready: still,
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
        ready: still,
      };
    default:
      return phase;
  }
}

// Stopping the clock --------------------------------------------------------------------------

function paused(game: Game, event: Of<'paused'>): Step {
  if (game.pausedAt !== null || !('deadline' in game.phase)) return same(game, 'ignored');
  return changed({ ...game, pausedAt: event.at }, event);
}

function unpaused(game: Game, event: Of<'unpaused'>): Step {
  if (game.pausedAt === null) return same(game, 'ignored');
  const phase = later(game.phase, event.at - game.pausedAt);
  return changed(onceDone({ ...game, phase, pausedAt: null }, event.at), event);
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
