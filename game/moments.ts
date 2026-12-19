// What just happened, as the room would put it. The server sends the shared display a fresh view
// each time something changes; comparing it with the one before gives the moments worth a sound
// or a bit of movement.
import type { LiveTeam, RoomStage, ScreenView, ShownPlay } from './views.ts';

export type Moment =
  | { name: 'team-joined'; team: LiveTeam }
  | { name: 'team-dropped'; team: LiveTeam }
  | { name: 'team-back'; team: LiveTeam }
  | { name: 'round-opened' }
  /** Which joker, and on whom, comes with 'question-opened'. Until then only the team knows. */
  | { name: 'joker-played'; team: LiveTeam }
  | { name: 'question-opened'; plays: ShownPlay[] }
  /** In a speed round, for each question it gets right. */
  | { name: 'team-answered'; team: LiveTeam }
  | { name: 'team-finished'; team: LiveTeam }
  /** Once for each of the last seconds of an open question or a speed round: 5, 4, 3, 2, 1. */
  | { name: 'last-seconds'; left: number }
  | { name: 'reveal' }
  | { name: 'scores-moved'; teams: LiveTeam[] }
  /** The teams that did best in the round that has just ended. */
  | { name: 'round-won'; teams: LiveTeam[] }
  | { name: 'game-won'; teams: LiveTeam[] }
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
        if (team.status === 'played') moments.push({ name: 'joker-played', team });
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
    case 'answer':
      return [{ name: 'question-opened', plays: stage.plays }];
    case 'speed':
      return [{ name: 'question-opened', plays: [] }];
    case 'reveal':
      return [{ name: 'reveal' }];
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
