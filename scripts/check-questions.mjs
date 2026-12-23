// Checks the question bank and the sets. Exits 1 and names what is wrong, if anything is.
//
//   node scripts/check-questions.mjs            checks questions/
//   node scripts/check-questions.mjs <folder>   checks another folder

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { LICENCES, readCredits } from '../game/credits.ts';
import { makesAGame, MEDIA_FILE, questionsIn } from '../game/pick.ts';
import { readSets } from '../game/sets.ts';
import { DEFAULT_SETTINGS } from '../game/settings.ts';
import { renderReview } from './make-review.mjs';

// Change these here and nowhere else.
export const RULES = {
  atLeastPerDifficulty: 5, // in each category, at each difficulty
  maxQuestion: 110, // characters, so it reads on a TV in a few seconds
  maxAnswer: 30,
  maxFact: 140,
  // Every display downloads these in the middle of a game, and every copy of the repository keeps them.
  maxBytes: { picture: 400_000, music: 500_000 },
};

const DIFFICULTIES = [1, 2, 3, 4, 5];
const REQUIRED = ['id', 'category', 'difficulty', 'question', 'correct', 'wrong'];
const MEDIA = ['picture', 'music'];
const OPTIONAL = ['for', 'fact', 'source', ...MEDIA];
/** Such a question is only asked in its own round, so it makes up for no ordinary one. */
const hasMedia = (q) => MEDIA.some((kind) => q?.[kind] !== undefined);
const AGES = ['kids', 'grandparents'];

// "The Beatles?" and "the beatles" count as the same.
const sameAs = (text) => {
  const plain = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return plain || text.trim();
};

/**
 * @param {Record<string, string>} files  file name to its text, such as { 'places.json': '[...]' }
 * @returns {{ problems: string[], bank: Record<string, object[]> }}
 */
export function checkQuestions(files, rules = RULES) {
  const problems = [];
  const bank = {};
  const idSeen = new Map();
  const questionSeen = new Map();

  if (Object.keys(files).length === 0) problems.push('There are no question files.');

  for (const [file, text] of Object.entries(files)) {
    const category = file.replace(/\.json$/, '');
    let list;
    try {
      list = JSON.parse(text);
    } catch (error) {
      problems.push(`${file}: this is not valid JSON, often a missing or extra comma. ${error.message}`);
      continue;
    }
    if (!Array.isArray(list)) {
      problems.push(`${file}: the file must be one list, starting with [ and ending with ].`);
      continue;
    }
    bank[category] = list;

    list.forEach((q, index) => {
      const place = `${file}, number ${index + 1} in the file`;
      if (q === null || typeof q !== 'object' || Array.isArray(q)) {
        problems.push(`${place}: this is not a question.`);
        return;
      }
      const name = typeof q.id === 'string' && q.id ? q.id : place;
      const problem = (what) => problems.push(`${name}: ${what}`);

      const textIsFine = (value, label, max) => {
        if (typeof value !== 'string' || value.trim() === '') {
          problem(`${label} is missing or empty.`);
          return false;
        }
        if (value !== value.trim()) problem(`${label} starts or ends with a space.`);
        const length = [...value].length;
        if (length > max) problem(`${label} is ${length} characters; the most is ${max}. "${value}"`);
        return true;
      };

      for (const key of Object.keys(q)) {
        if (![...REQUIRED, ...OPTIONAL].includes(key)) problem(`"${key}" is not a field a question can have.`);
      }

      if (typeof q.id !== 'string' || !new RegExp(`^${category}-\\d{3}$`).test(q.id)) {
        problem(`the id must be ${category}- and three digits, such as ${category}-001.`);
      } else if (idSeen.has(q.id)) {
        problem(`this id is used twice (${idSeen.get(q.id)}, and ${place}).`);
      } else {
        idSeen.set(q.id, place);
      }

      if (q.category !== category) problem(`the category must be "${category}", the same as the file name.`);
      if (!DIFFICULTIES.includes(q.difficulty)) problem('the difficulty must be 1, 2, 3, 4 or 5, without quotes.');

      if (textIsFine(q.question, 'the question', rules.maxQuestion)) {
        // "Which bird is this?" can be asked of many pictures, but only once of each.
        const key = [sameAs(q.question), q.picture ?? q.music ?? ''].join(' / ');
        if (questionSeen.has(key)) problem(`this repeats the question in ${questionSeen.get(key)}. "${q.question}"`);
        else questionSeen.set(key, name);
      }

      const answers = [];
      if (textIsFine(q.correct, 'the correct answer', rules.maxAnswer)) answers.push(q.correct);
      if (!Array.isArray(q.wrong) || q.wrong.length !== 3) {
        problem(`there must be exactly 3 wrong answers${Array.isArray(q.wrong) ? `, not ${q.wrong.length}` : ''}.`);
      }
      if (Array.isArray(q.wrong)) {
        q.wrong.forEach((answer, i) => {
          if (textIsFine(answer, `wrong answer ${i + 1}`, rules.maxAnswer)) answers.push(answer);
        });
      }
      const answerSeen = new Set();
      for (const answer of answers) {
        if (answerSeen.has(sameAs(answer))) problem(`"${answer}" is there twice; the four answers must be different.`);
        answerSeen.add(sameAs(answer));
      }

      if ('for' in q && !AGES.includes(q.for)) {
        problem('"for" must be "kids" or "grandparents". Leave it out when the question is for everyone.');
      }
      if ('fact' in q) textIsFine(q.fact, 'the fact', rules.maxFact);
      if ('source' in q && !(typeof q.source === 'string' && /^https?:\/\/\S+$/.test(q.source) && URL.canParse(q.source))) {
        problem('the source must be a web address, starting with https://.');
      }
      for (const kind of MEDIA) {
        if (kind in q && !(typeof q[kind] === 'string' && MEDIA_FILE[kind].test(q[kind]))) {
          const like = kind === 'music' ? 'silent-night.mp3' : 'robin.jpg';
          problem(`"${kind}" must be the name of a file in media/, in small letters, such as ${like}.`);
        }
      }
      if (MEDIA.every((kind) => kind in q)) problem('it can have a picture or music, not both.');
    });

    for (const difficulty of DIFFICULTIES) {
      const count = list.filter((q) => q?.difficulty === difficulty && !hasMedia(q)).length;
      if (count < rules.atLeastPerDifficulty) {
        problems.push(`${file}: ${count} at difficulty ${difficulty}; it needs at least ${rules.atLeastPerDifficulty}.`);
      }
    }
  }
  return { problems, bank };
}

/**
 * Every category a set names must exist, and every set must have enough for a whole game.
 * @param {string} text  what is in sets/sets.json
 */
export function checkSets(text, bank) {
  const { sets, problems } = readSets(text, Object.keys(bank));
  const all = Object.values(bank).flat();
  for (const set of sets) {
    const own = questionsIn(all, set);
    if (!makesAGame(own, DEFAULT_SETTINGS)) {
      problems.push(`${set.id}: its ${own.length} questions are too few for a whole game, or too few of them are easy.`);
    }
  }
  return { sets, problems: problems.map((problem) => `sets/sets.json, ${problem}`) };
}

/**
 * Every picture and clip must be there, be small, and have a row in CREDITS.md that says whose it is.
 * @param {Record<string, number>} sizes  each file in media/, and its size in bytes
 * @param {string} credits  what is in CREDITS.md
 */
export function checkMedia(bank, sizes, credits, rules = RULES) {
  const problems = [];
  const credited = readCredits(credits);
  const used = new Set();
  for (const q of Object.values(bank).flat()) {
    for (const kind of MEDIA) {
      const file = q[kind];
      if (file === undefined) continue;
      used.add(file);
      const size = sizes[file];
      const most = rules.maxBytes[kind];
      if (size === undefined) problems.push(`${q.id}: media/${file} is missing.`);
      else if (size > most) {
        problems.push(`${q.id}: media/${file} is ${Math.ceil(size / 1000)} KB; the most is ${most / 1000}.`);
      }
      const credit = credited.get(file);
      if (!credit) problems.push(`${q.id}: ${file} has no row in CREDITS.md.`);
    }
  }
  for (const { file, page, by, licence } of credited.values()) {
    const problem = (what) => problems.push(`CREDITS.md, ${file}: ${what}`);
    if (!used.has(file)) problem('no question uses it.');
    if (!by) problem('it doesn’t say who made it.');
    if (!LICENCES.test(licence)) problem(`"${licence}" is not a licence we can use.`);
    else if (licence !== 'Our own' && !page.startsWith('https://')) problem('it needs a link to its page.');
  }
  for (const file of Object.keys(sizes)) {
    if (!used.has(file)) problems.push(`media/${file}: no question uses it.`);
  }
  return problems;
}

/** Reads a folder and checks everything in it, the sets and the review page too. */
export function checkFolder(folder) {
  const names = readdirSync(folder).filter((name) => name.endsWith('.json')).sort();
  const files = Object.fromEntries(names.map((name) => [name, readFileSync(join(folder, name), 'utf8')]));
  const { problems, bank } = checkQuestions(files);
  let sets = [];

  // A broken file can't be turned into a page or a game, so only look when the questions are right.
  if (problems.length === 0) {
    const page = join(folder, 'REVIEW.md');
    const now = existsSync(page) ? readFileSync(page, 'utf8').replaceAll('\r\n', '\n') : null;
    if (now !== renderReview(bank)) {
      problems.push(`REVIEW.md is ${now === null ? 'missing' : 'out of date'}. Run: node scripts/make-review.mjs`);
    }
    const setsFile = join(folder, 'sets', 'sets.json');
    if (existsSync(setsFile)) {
      const checked = checkSets(readFileSync(setsFile, 'utf8'), bank);
      sets = checked.sets;
      problems.push(...checked.problems);
    }
    const media = join(folder, 'media');
    const kept = existsSync(media) ? readdirSync(media).filter((name) => !name.startsWith('.')) : [];
    const sizes = Object.fromEntries(kept.map((name) => [name, statSync(join(media, name)).size]));
    const credits = join(folder, 'CREDITS.md');
    problems.push(...checkMedia(bank, sizes, existsSync(credits) ? readFileSync(credits, 'utf8') : ''));
  }
  return { problems, bank, sets };
}

if (import.meta.main) {
  const folder = process.argv[2] ?? join(import.meta.dirname, '..', 'questions');
  const { problems, bank, sets } = checkFolder(folder);
  const total = Object.values(bank).flat().length;
  if (problems.length > 0) {
    console.error(problems.join('\n'));
    console.error(`\n${problems.length} ${problems.length === 1 ? 'problem' : 'problems'} in ${relative('.', folder) || '.'}`);
    process.exitCode = 1;
  } else {
    const line = (name, list) => {
      const plain = list.filter((q) => !hasMedia(q));
      const spread = DIFFICULTIES.map((d) => plain.filter((q) => q.difficulty === d).length).join(' ');
      const [pictures, clips] = MEDIA.map((kind) => list.filter((q) => q[kind]).length);
      const more = pictures + clips > 0 ? `   and ${pictures} with a picture, ${clips} with music` : '';
      console.log(`${name.padEnd(22)} ${String(plain.length).padStart(3)}   by difficulty: ${spread}${more}`);
    };
    for (const [category, list] of Object.entries(bank)) line(category, list);
    if (sets.length > 0) console.log('\nThe sets:');
    for (const set of sets) line(set.id, questionsIn(Object.values(bank).flat(), set));
    console.log();
    const forAge = AGES.map((age) => `${Object.values(bank).flat().filter((q) => q.for === age).length} for ${age}`);
    console.log(`${'marked for an age'.padEnd(22)} ${forAge.join(', ')}`);
    console.log(`All ${total} questions are fine, and REVIEW.md is up to date.`);
  }
}
