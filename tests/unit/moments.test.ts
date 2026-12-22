import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Moment, momentsBetween } from '../../game/moments.ts';
import { type ScreenView, screenView } from '../../game/views.ts';
import { Table } from './helpers.ts';

/** Watches a game as the display does: one view after another. */
class Display {
  here = new Set<string>();
  #last: ScreenView | null = null;
  readonly #table: Table;

  constructor(table: Table) {
    this.#table = table;
  }

  look(): Moment[] {
    const view = screenView(this.#table.game, '', new Set(this.here), true);
    const moments = momentsBetween(this.#last, view);
    this.#last = view;
    return moments;
  }

  /** What was heard, in short: "team-joined a", "scores-moved a b". */
  hear(): string[] {
    return this.look().map((moment) => {
      const teams = 'team' in moment ? [moment.team] : 'teams' in moment ? moment.teams : [];
      return [moment.name, ...teams.map((team) => team.id)].join(' ');
    });
  }
}

test('a question, moment by moment', () => {
  const table = new Table();
  const display = new Display(table);
  assert.deepEqual(display.hear(), [], 'a display that has just opened starts quietly');

  display.here.add('a').add('b');
  table.join('a', 'b');
  assert.deepEqual(display.hear(), ['team-joined a', 'team-joined b']);
  assert.deepEqual(display.hear(), [], 'each moment is heard once');
  display.here.delete('b');
  assert.deepEqual(display.hear(), ['team-dropped b']);
  display.here.add('b');
  assert.deepEqual(display.hear(), ['team-back b']);

  table.next();
  assert.deepEqual(display.hear(), ['round-opened']);
  table.next();
  assert.deepEqual(display.hear(), ['jokers-opened']);
  table.joker('a', 'thief', 'b');
  assert.deepEqual(display.hear(), ['team-ready a'], 'and nothing about a joker');
  table.send({ type: 'paused' });
  assert.deepEqual(display.hear(), ['paused']);
  table.send({ type: 'unpaused' });
  assert.deepEqual(display.hear(), ['unpaused']);
  table.next();
  assert.deepEqual(display.look(), [{ name: 'question-opened', clip: false }]);
  table.wrong('a');
  assert.deepEqual(display.hear(), ['team-answered a']);
  table.right('b');
  const [reveal, moved] = display.look();
  assert.ok(reveal?.name === 'reveal' && moved?.name === 'scores-moved');
  assert.equal(reveal.right, 1);
  assert.deepEqual(
    reveal.plays.map((play) => [play.team.id, play.joker, play.target?.id, play.stolen]),
    [['a', 'thief', 'b', 10]],
    'only now is the thief unmasked',
  );
});

test('who won a round, a speed round and the game', () => {
  const table = new Table({ questionsPerRound: 1 }).join('a', 'b').to('answer');
  const display = new Display(table);
  display.look();
  table.right('b');
  table.wrong('a');
  assert.deepEqual(display.hear(), ['reveal', 'scores-moved b']);
  table.next();
  assert.deepEqual(display.hear(), ['round-won b']);

  table.to('speed');
  assert.deepEqual(display.hear(), ['race-started']);
  table.right('a');
  assert.deepEqual(display.hear(), ['team-answered a']);
  for (let i = 0; i < 4; i++) table.right('a');
  assert.deepEqual(display.hear(), ['team-finished a']);
  for (let i = 0; i < 5; i++) table.right('b');
  assert.deepEqual(display.hear(), ['round-won a']);

  table.to('final');
  assert.deepEqual(display.hear(), ['game-won b']);
});

test('a round can be won by two, and best in the round isn’t the same as leading', () => {
  const table = new Table({ questionsPerRound: 1 }).join('a', 'b', 'c').to('answer');
  const display = new Display(table);
  table.right('a');
  table.to('scores').to('answer');
  display.look();
  table.right('b');
  table.right('c');
  table.to('scores');
  assert.deepEqual(display.hear(), ['round-won b c', 'scores-moved b c']);
});
