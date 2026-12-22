import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkQuestions, checkSets, RULES } from './check-questions.mjs';
import { renderReview } from './make-review.mjs';

const CHECKER = join(import.meta.dirname, 'check-questions.mjs');

// A small bank with nothing wrong with it: one category, 5 questions at each difficulty.
const goodList = (category = 'places') =>
  Array.from({ length: 25 }, (_, i) => ({
    id: `${category}-${String(i + 1).padStart(3, '0')}`,
    category,
    difficulty: Math.floor(i / 5) + 1,
    question: `What is ${category} question ${i + 1}?`,
    correct: 'Right',
    wrong: ['Wrong one', 'Wrong two', 'Wrong three'],
    fact: 'A fact.',
    source: 'https://example.org/page',
  }));

const problemsIn = (list, file = 'places.json') => checkQuestions({ [file]: JSON.stringify(list) }).problems;

// Breaks question 7 and expects one problem, naming it and saying this.
const broken = (name, change, says) =>
  test(`catches ${name}`, () => {
    const list = goodList();
    change(list[6], list);
    const problems = problemsIn(list);
    assert.equal(problems.length, 1, problems.join('\n'));
    assert.match(problems[0], /places-007|number 7 in the file/);
    assert.match(problems[0], says);
  });

test('a good bank has no problems', () => assert.deepEqual(problemsIn(goodList()), []));

test('fact and source can be left out', () => {
  const list = goodList();
  delete list[6].fact;
  delete list[6].source;
  assert.deepEqual(problemsIn(list), []);
});

test('a question can be marked for the kids or for the grandparents', () => {
  const list = goodList();
  list[6].for = 'kids';
  list[7].for = 'grandparents';
  assert.deepEqual(problemsIn(list), []);
});

test('lengths right at the limit are fine', () => {
  const list = goodList();
  list[6].question = 'é'.repeat(RULES.maxQuestion);
  list[6].correct = 'é'.repeat(RULES.maxAnswer);
  list[6].fact = 'é'.repeat(RULES.maxFact);
  assert.deepEqual(problemsIn(list), []);
});

broken('a missing question', (q) => delete q.question, /the question is missing/);
broken('an empty answer', (q) => (q.correct = ' '), /the correct answer is missing or empty/);
broken('an answer that is a number', (q) => (q.wrong[1] = 1066), /wrong answer 2 is missing or empty/);
broken('a stray space', (q) => (q.correct = 'Right '), /starts or ends with a space/);
broken('a misspelt field', (q) => (q.facts = 'Oops'), /"facts" is not a field/);
broken('a missing id', (q) => delete q.id, /the id must be places- and three digits/);
broken('an id used twice', (q, list) => (list[7].id = q.id), /used twice/);
broken('the wrong category', (q) => (q.category = 'history'), /the category must be "places"/);
broken('two wrong answers', (q) => q.wrong.pop(), /exactly 3 wrong answers, not 2/);
broken('four wrong answers', (q) => q.wrong.push('Wrong four'), /exactly 3 wrong answers, not 4/);
broken('no wrong answers', (q) => delete q.wrong, /exactly 3 wrong answers/);
broken('a wrong answer that is the right one', (q) => (q.wrong[2] = 'right!'), /"right!" is there twice/);
broken('the same wrong answer twice', (q) => (q.wrong[2] = 'Wrong one'), /"Wrong one" is there twice/);
broken('a question that is too long', (q) => (q.question = 'a'.repeat(RULES.maxQuestion + 1)), /is 111 characters/);
broken('an answer that is too long', (q) => (q.wrong[0] = 'a'.repeat(RULES.maxAnswer + 1)), /is 31 characters/);
broken('a fact that is too long', (q) => (q.fact = 'a'.repeat(RULES.maxFact + 1)), /the fact is 141 characters/);
broken('an empty fact', (q) => (q.fact = ''), /the fact is missing or empty/);
broken('an age there is no mark for', (q) => (q.for = 'teenagers'), /"for" must be "kids" or "grandparents"/);
broken('an age left empty', (q) => (q.for = ''), /"for" must be "kids" or "grandparents"/);
broken('a source that is not an address', (q) => (q.source = 'Wikipedia'), /the source must be a web address/);

test('catches an id from another category', () => {
  const list = goodList();
  list[6].id = 'history-007';
  assert.deepEqual(problemsIn(list), ['history-007: the id must be places- and three digits, such as places-001.']);
});

test('catches a question asked again, even with other capitals and punctuation', () => {
  const list = goodList();
  list[9].question = list[6].question.toUpperCase().replace('?', '');
  const problems = problemsIn(list);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /places-010: this repeats the question in places-007/);
});

test('catches a question repeated in another category', () => {
  const places = goodList();
  const history = goodList('history');
  history[0].question = places[6].question;
  const { problems } = checkQuestions({ 'places.json': JSON.stringify(places), 'history.json': JSON.stringify(history) });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /history-001: this repeats the question in places-007/);
});

for (const difficulty of [0, 6, 2.5, '2', undefined]) {
  test(`catches a difficulty of ${JSON.stringify(difficulty)}`, () => {
    const list = goodList();
    list[6].difficulty = difficulty;
    const problems = problemsIn(list);
    assert.match(problems[0], /places-007: the difficulty must be 1, 2, 3, 4 or 5/);
    assert.match(problems[1], /places\.json: 4 at difficulty 2; it needs at least 5/);
  });
}

test('catches a difficulty with too few questions, and allows more than enough', () => {
  const list = goodList();
  list[6].difficulty = 4;
  assert.deepEqual(problemsIn(list), ['places.json: 4 at difficulty 2; it needs at least 5.']);
});

test('catches JSON that does not parse, and says which file', () => {
  const { problems } = checkQuestions({ 'places.json': '[{ "id": "places-001" "category": "places" }]' });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^places\.json: this is not valid JSON/);
});

test('catches a file that is not a list, an entry that is not a question, and no files at all', () => {
  assert.match(problemsIn({ questions: [] })[0], /must be one list/);
  assert.match(problemsIn([...goodList(), null])[0], /number 26 in the file: this is not a question/);
  assert.deepEqual(checkQuestions({}).problems, ['There are no question files.']);
});

test('the review page shows every question, and keeps odd characters out of the table', () => {
  const list = goodList();
  list[6].question = 'Is it a | or a *?';
  const page = renderReview({ places: list });
  for (const q of list) assert.ok(page.includes(`[${q.id.slice(-3)}](https://example.org/page)`), q.id);
  assert.ok(page.includes('Is it a \\| or a \\*?'));
  assert.ok(page.includes('**Right** | Wrong one · Wrong two · Wrong three'));
});

test('the review page marks the questions for one age, and no others', () => {
  const list = goodList();
  list[6].for = 'kids';
  list[7].for = 'grandparents';
  const rows = renderReview({ places: list }).split('\n').filter((line) => line.includes('**Right**'));
  assert.equal(rows.length, 25);
  assert.deepEqual(rows.filter((row) => row.includes('🧒')), [rows[6]]);
  assert.deepEqual(rows.filter((row) => row.includes('👵')), [rows[7]]);
});

test('a set has to name categories there are, and have enough for a whole game', () => {
  const lists = { places: goodList(), history: goodList('history') };
  const both = { id: 'both', name: 'Both', emoji: '🌍', categories: ['places', 'history'] };
  const problemsWith = (...sets) => checkSets(JSON.stringify(sets), lists).problems;
  assert.deepEqual(problemsWith(both), []);
  assert.deepEqual(problemsWith({ ...both, categories: ['places', 'history', 'filsm'] }), [
    'sets/sets.json, both: there is no category "filsm"',
  ]);
  const [few, ...none] = problemsWith({ ...both, categories: ['places'] });
  assert.match(few, /both: its 25 questions are too few for a whole game/);
  assert.deepEqual(none, []);
  assert.match(checkSets('[{]', lists).problems[0], /sets\/sets\.json, not valid JSON/);
});

test('the command', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'questions-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const save = (list) => writeFileSync(join(folder, 'places.json'), JSON.stringify(list));
  const run = (...args) => spawnSync(process.execPath, [CHECKER, ...args], { encoding: 'utf8' });

  await t.test('fails when REVIEW.md is missing', () => {
    save(goodList());
    const result = run(folder);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /REVIEW\.md is missing/);
  });

  await t.test('passes when REVIEW.md is up to date', () => {
    writeFileSync(join(folder, 'REVIEW.md'), renderReview({ places: goodList() }));
    const result = run(folder);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /All 25 questions are fine/);
  });

  await t.test('fails when a question changes and REVIEW.md does not', () => {
    const list = goodList();
    list[6].correct = 'Something else';
    save(list);
    const result = run(folder);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /REVIEW\.md is out of date/);
  });

  await t.test('fails on a broken question and names it', () => {
    const list = goodList();
    list[6].wrong.pop();
    save(list);
    const result = run(folder);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /places-007: there must be exactly 3 wrong answers/);
  });

  await t.test('looks at the sets, when there are any', () => {
    save(goodList());
    mkdirSync(join(folder, 'sets'));
    writeFileSync(join(folder, 'sets', 'sets.json'), '[7]');
    const result = run(folder);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /sets\/sets\.json, set 1: it is not a set/);
  });

  await t.test('passes on the real questions', () => {
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /The sets:\neverything /);
  });
});
