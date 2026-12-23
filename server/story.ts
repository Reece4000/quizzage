// The log of a game, told in plain words.
import { createGame, questionAt, step } from '../game/engine.ts';
import { standings } from '../game/scoring.ts';
import type { CreatedEvent, Game } from '../game/types.ts';
import type { LogLine } from './log.ts';

const signed = (points: number) => (points > 0 ? `+${points}` : `${points}`);
const seconds = (ms: number) => `${(ms / 1000).toFixed(3)}s`;

export function report(lines: [CreatedEvent, ...LogLine[]]): string {
  const [created, ...events] = lines;
  const out = [`Game ${created.code}, ${new Date(created.at).toISOString()}`];
  let game = createGame(created);
  for (const event of events) {
    if (event.type === 'created') continue;
    const before = game;
    ({ game } = step(game, event));
    const what = happened(event, before, game);
    if (what) out.push(`  ${`#${event.seq}`.padEnd(7)}${what}`);
    if (game.step !== before.step) out.push(...arrivedAt(game));
  }
  return out.join('\n');
}

const nameOf = (game: Game, id: string | undefined) =>
  game.teams.find((team) => team.id === id)?.name ?? 'nobody';

/** One event that a team caused. */
function happened(event: LogLine, before: Game, game: Game): string | undefined {
  switch (event.type) {
    case 'joined':
      return `${nameOf(game, event.team)} joins, ${event.people} on the phone`;
    case 'joker': {
      const on = event.target ? ` on ${nameOf(game, event.target)}` : '';
      return `${nameOf(game, event.team)} plays ${event.joker}${on}`;
    }
    case 'answer': {
      const [round = 0, index = 0] = event.q.split('.').map(Number);
      const question = questionAt(game, round, index);
      const { phase } = before;
      const when = 'startedAt' in phase ? `${seconds(event.at - phase.startedAt)}  ` : '';
      const verdict = event.choice === question.correct ? 'right' : 'wrong';
      const counts = ['locked', 'right', 'wrong'].includes(event.outcome);
      return (
        `${when}${nameOf(game, event.team)}: ${question.choices[event.choice]}, ${verdict}` +
        (counts ? '' : ` (doesn't count: ${event.outcome})`)
      );
    }
    case 'removed':
      return `${nameOf(before, event.team)} is taken out`;
    case 'paused':
      return 'paused';
    case 'unpaused':
      return 'carries on';
    case 'restarted':
      return 'the server restarted';
    default:
      return undefined;
  }
}

/** What a new phase of the game looks like. */
function arrivedAt(game: Game): string[] {
  const { phase } = game;
  switch (phase.name) {
    case 'intro': {
      const kind = game.rounds[phase.round]?.kind ?? 'round';
      const which = kind === 'round' ? '' : `, a ${kind} round`;
      return ['', `Round ${phase.round + 1} of ${game.rounds.length}${which}`];
    }
    case 'answer':
      return [`Question ${phase.index + 1}: ${questionAt(game, phase.round, phase.index).text}`];
    case 'reveal':
      return game.teams.map((team) => {
        const gained = phase.results[team.id]?.gained ?? 0;
        return `    ${team.name} ${signed(gained)}, now ${team.score}`;
      });
    case 'speedResults':
      return phase.finished.map((id, i) => {
        const won = Object.values(phase.won[id] ?? {}).reduce((sum, n) => sum + n, 0);
        const time = seconds(phase.runs[id]?.ms ?? 0);
        return `    ${i + 1}. ${nameOf(game, id)} in ${time}, wins ${won} jokers`;
      });
    case 'scores':
    case 'final':
      return [
        '',
        phase.name === 'final' ? 'Final scores' : 'Scores',
        ...standings(game.teams).map(
          ({ place, team, score }) => `  ${place}. ${nameOf(game, team)}, ${score} points`,
        ),
      ];
    default:
      return [];
  }
}
