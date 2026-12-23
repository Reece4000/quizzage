// What just happened, as the room would put it. The server sends the shared display a fresh view
// each time something changes; comparing it with the one before gives the moments worth a sound
// or a bit of movement.
import type { LiveTeam, RoomStage, ScreenView, ShownPlay } from './views.ts';

export type Moment =
  | { name: 'team-joined'; team: LiveTeam }
  | { name: 'team-dropped'; team: LiveTeam }
  | { name: 'team-back'; team: LiveTeam }
  | { name: 'round-opened' }
  /** 3, 2, 1, before a speed round. */
  | { name: 'count-in'; left: number }
  | { name: 'race-started' }
  | { name: 'jokers-opened' }
  /** It has picked a joker or kept them, or it has seen enough. Nobody else knows which. */
  | { name: 'team-ready'; team: LiveTeam }
  /** `clip`: it's a tune, which has the room to itself. */
  | { name: 'question-opened'; clip: boolean }
  /** In a speed round, for each question it gets right. */
  | { name: 'team-answered'; team: LiveTeam }
  | { name: 'team-finished'; team: LiveTeam }
  /** Once for each of the last seconds of an open question or a speed round: 5, 4, 3, 2, 1. */
  | { name: 'last-seconds'; left: number }
  /** The right answer, how many had it, and the jokers that were played in secret. */
  | { name: 'reveal'; right: number; plays: ShownPlay[] }
  | { name: 'scores-moved'; teams: LiveTeam[] }
  /** The teams that did best in the round that has just ended. */
  | { name: 'round-won'; teams: LiveTeam[] }
  | { name: 'game-won'; teams: LiveTeam[] }
  /** At the very end: third, second, and then first. */
  | { name: 'podium'; place: number }
  | { name: 'paused' }
  | { name: 'unpaused' };

export const LAST_SECONDS = 5;

export function momentsBetween(before: ScreenView | null, after: ScreenView): Moment[] {
  // A display that has just been opened, or reloaded, has missed nothing it should make a noise of.
  if (!before || before.code !== after.code) return [];
  const moments: Moment[] = [];
  const was = new Map(before.teams.map((team) => [team.id, team]));

  for (const team of after.teams) {
    const old = was.get(team.id);
    if (!old) moments.push({ name: 'team-joined', team });
    else if (old.here !== team.here) {
      moments.push({ name: team.here ? 'team-back' : 'team-dropped', team });
    }
  }

  const stopped = (view: ScreenView) => view.clock !== null && view.clock.stoppedAt !== null;
  if (stopped(after) && !stopped(before)) moments.push({ name: 'paused' });
  if (stopped(before) && !stopped(after)) moments.push({ name: 'unpaused' });

  if (after.step !== before.step) moments.push(...arriving(after.stage, after.teams));
  else {
    for (const team of after.teams) {
      const old = was.get(team.id);
      if (team.status !== null && team.status !== old?.status) {
        if (team.status === 'ready') moments.push({ name: 'team-ready', team });
        if (team.status === 'answered') moments.push({ name: 'team-answered', team });
        if (team.status === 'finished') moments.push({ name: 'team-finished', team });
      } else if (team.done > (old?.done ?? 0)) moments.push({ name: 'team-answered', team });
    }
  }

  const moved = after.teams.filter((team) => {
    const old = was.get(team.id);
    return old !== undefined && old.score !== team.score;
  });
  if (moved.length > 0) moments.push({ name: 'scores-moved', teams: moved });
  return moments;
}

function arriving(stage: RoomStage, teams: LiveTeam[]): Moment[] {
  switch (stage.name) {
    case 'intro':
      return [{ name: 'round-opened' }];
    case 'joker':
      return [{ name: 'jokers-opened' }];
    case 'answer':
      return [{ name: 'question-opened', clip: stage.media?.kind === 'music' }];
    case 'speed':
      return [{ name: 'race-started' }];
    case 'reveal': {
      const right = stage.answers.filter((answer) => answer.right).length;
      return [{ name: 'reveal', right, plays: stage.plays }];
    }
    case 'scores': {
      const best = Math.max(...teams.map((team) => team.gained ?? 0));
      return [{ name: 'round-won', teams: teams.filter((team) => team.gained === best) }];
    }
    case 'speedResults': {
      const first = teams.filter((team) => team.id === stage.finished[0]?.id);
      return first.length > 0 ? [{ name: 'round-won', teams: first }] : [];
    }
    case 'final':
      return [{ name: 'game-won', teams: teams.filter((team) => team.place === 1) }];
    default:
      return [];
  }
}
