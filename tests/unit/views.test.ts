// What gets out, and when. These walk a whole game and look at everything each screen is sent.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Game, Question } from '../../game/types.ts';
import { hostView, screenView, teamView } from '../../game/views.ts';
import { Table } from './helpers.ts';

const TEAMS = ['a', 'b', 'c'];

const everything = (game: Game) => ({
  ...Object.fromEntries(TEAMS.map((team) => [team, teamView(game, team)])),
  screen: screenView(game, 'http://quiz/TEST', new Set(TEAMS), true),
  watcher: screenView(game, 'http://quiz/TEST', new Set(), false),
  host: hostView(game, 'http://quiz/TEST', new Set(TEAMS)),
});

const display = (table: Table) => screenView(table.game, '', new Set(TEAMS), true);

/** The same game, but with another answer being the right one. */
const withOtherAnswer = (game: Game): Game => ({
  ...game,
  rounds: game.rounds.map((round) => ({
    ...round,
    questions: round.questions.map((q) => ({
      ...q,
      correct: [0, 1, 2, 3].find((i) => i !== q.correct && !q.removes.includes(i)) ?? 0,
      fact: 'Another fact',
    })),
  })),
});

function walk(visit: (table: Table) => void) {
  const table = new Table({ questionsPerRound: 4 }).join(...TEAMS);
  for (;;) {
    visit(table);
    const { phase } = table.game;
    if (phase.name === 'final') return;
    if (phase.name === 'joker' && phase.index === 0) {
      table.joker('a', 'fifty');
      visit(table);
      table.joker('c', 'thief', 'a');
      visit(table);
      table.joker('b', 'double');
      table.to('answer');
    } else if (phase.name === 'answer') {
      table.right('a');
      visit(table);
      table.wrong('c');
      visit(table);
      table.right('b');
    } else if (phase.name === 'speed') {
      table.right('a');
      visit(table);
      table.wrong('c');
      visit(table);
      if (phase.runs.a?.index === 4) table.timeUp();
    } else table.next();
  }
}

const mentions = (text: string, question: Question) =>
  [question.text, ...question.choices, question.fact ?? question.text].some((part) =>
    text.includes(part),
  );

test('no question is sent before its time: not one of the 22, to anyone, in any phase', () => {
  let checked = 0;
  walk(({ game }) => {
    const { phase } = game;
    for (const [who, view] of Object.entries(everything(game))) {
      const sent = JSON.stringify(view);
      for (const [r, round] of game.rounds.entries()) {
        for (const [i, question] of round.questions.entries()) {
          if (!mentions(sent, question)) continue;
          checked += 1;
          assert.ok(
            phase.name === 'answer' || phase.name === 'reveal' || phase.name === 'speed',
            `${who} was sent a question during ${phase.name}`,
          );
          assert.equal(r, phase.round, `${who} was sent a question of another round`);
          if (phase.name === 'speed') {
            assert.ok(TEAMS.includes(who), `the ${who} was sent a speed question`);
            assert.equal(i, phase.runs[who]?.index);
          } else assert.equal(i, phase.index, `${who} was sent another question`);
        }
      }
    }
  });
  assert.ok(checked > 100, `only ${checked} questions seen`);
});

test('until the reveal, nothing sent depends on which answer is right', () => {
  const phases = new Set<string>();
  walk(({ game }) => {
    if (game.phase.name === 'reveal') return;
    phases.add(game.phase.name);
    assert.deepEqual(everything(withOtherAnswer(game)), everything(game));
    assert.ok(!/"(correct|fact)"/.test(JSON.stringify(everything(game))));
  });
  assert.ok(phases.has('answer') && phases.has('speed') && phases.has('joker'));
});

test('while a question is open, the room sees who has answered, but not who was right', () => {
  const sent = (first: 'right' | 'wrong') => {
    const table = new Table().join(...TEAMS).to('answer');
    table[first]('a');
    const shown = screenView(table.game, '', new Set(), true);
    assert.deepEqual(
      shown.teams.map((team) => [team.id, team.status, team.score]),
      [
        ['a', 'answered', 0],
        ['b', null, 0],
        ['c', null, 0],
      ],
    );
    return [shown, hostView(table.game, '', new Set()), teamView(table.game, 'b')];
  };
  assert.deepEqual(sent('right'), sent('wrong'));
});

test('the secret a phone is never sent', () => {
  walk(({ game }) => assert.ok(!JSON.stringify(everything(game)).includes('hash of')));
});

test('a 50/50 shows on the phone that played it, and nowhere else', () => {
  const table = new Table().join('a', 'b').to('joker');
  table.joker('a', 'fifty');
  table.to('answer');
  const removed = (team: string) => {
    const { stage } = teamView(table.game, team);
    assert.ok(stage.name === 'answer');
    return stage.removed;
  };
  assert.deepEqual(removed('a'), table.question('a').removes);
  assert.deepEqual(removed('b'), []);
  assert.ok(!JSON.stringify(display(table)).includes('removed'));
});

test('while jokers are picked, a taken target is greyed out, and the target isn’t told', () => {
  const table = new Table().join('a', 'b', 'c').to('joker');
  table.joker('a', 'thief', 'c');
  const targets = (team: string) => {
    const { stage } = teamView(table.game, team);
    assert.ok(stage.name === 'joker');
    return stage.targets.thief.map(({ id, taken }) => [id, taken]);
  };
  assert.deepEqual(targets('b'), [
    ['a', false],
    ['c', true],
  ]);
  assert.deepEqual(targets('c'), [
    ['a', false],
    ['b', false],
  ]);
});

test('nobody can tell that a joker was played until the reveal', () => {
  // The same question twice: team a plays a joker, or says that it keeps them.
  const pair = (act: (table: Table) => void) => {
    const played = new Table().join(...TEAMS).to('joker');
    const kept = new Table().join(...TEAMS).to('joker');
    act(played);
    kept.ready('a');
    return { played, kept };
  };
  const seenBy = (who: string[], { game }: Table) => {
    const all: Record<string, unknown> = everything(game);
    return who.map((each) => all[each]);
  };
  const room = ['screen', 'watcher', 'host'];
  const same = (who: string[], { played, kept }: ReturnType<typeof pair>, when: string) =>
    assert.deepEqual(seenBy(who, played), seenBy(who, kept), when);

  const cases = [
    // Above all, a team that knew of the thief would get it wrong on purpose.
    { what: 'a thief on c', act: (t: Table) => t.joker('a', 'thief', 'c'), picking: ['c'], open: ['b', 'c'] },
    // Team c has to be told that it can't answer, but the room isn't.
    { what: 'a block on c', act: (t: Table) => t.joker('a', 'block', 'c'), picking: ['c'], open: ['b'] },
    { what: 'a double', act: (t: Table) => t.joker('a', 'double'), picking: ['b', 'c'], open: ['b', 'c'] },
    { what: 'a 50/50', act: (t: Table) => t.joker('a', 'fifty'), picking: ['b', 'c'], open: ['b', 'c'] },
  ];
  for (const { what, act, picking, open } of cases) {
    const tables = pair((table) => assert.equal(act(table), 'played'));
    same([...room, ...picking], tables, `${what}, while jokers are picked`);
    tables.played.to('answer');
    tables.kept.to('answer');
    same([...room, ...open], tables, `${what}, while the question is open`);
    for (const table of [tables.played, tables.kept]) table.right('b');
    same([...room, ...open], tables, `${what}, once a team has answered`);
    tables.played.to('reveal');
    const { stage } = display(tables.played);
    assert.ok(stage.name === 'reveal');
    assert.deepEqual(stage.plays.map(({ team }) => team.id), ['a'], `${what}, at the reveal`);
  }
});

test('the reveal tells each team what happened to it', () => {
  const table = new Table().join('a', 'b', 'c').to('joker');
  table.joker('a', 'double');
  table.joker('b', 'thief', 'a');
  table.to('answer');
  table.right('a');
  table.wrong('b');
  table.right('c');
  const result = (team: string) => {
    const { stage } = teamView(table.game, team);
    assert.ok(stage.name === 'reveal');
    return stage.result;
  };
  assert.equal(result('a').doubled, true);
  assert.equal(result('a').stolenBy?.id, 'b');
  assert.equal(result('a').gained, 0);
  assert.equal(result('b').stolenFrom?.id, 'a');
  assert.equal(result('b').stolen, 20);
  assert.equal(result('b').gained, 20);
  assert.equal(result('c').place, 2);
});

test('the display always knows every team’s score, and whether its phone is connected', () => {
  walk(({ game }) => {
    const { teams } = screenView(game, '', new Set(['a', 'c']), false);
    assert.deepEqual(
      teams.map((team) => [team.id, team.here, team.score]).toSorted(),
      game.teams.map((team) => [team.id, team.id !== 'b', team.score]),
    );
    const scores = teams.map((team) => team.score);
    assert.deepEqual(scores, scores.toSorted((a, b) => b - a));
  });
});
