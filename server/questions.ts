// Reads the question bank: every questions/<category>.json, checked question by question, and the
// sets they make, from questions/sets/sets.json.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { creditLine, readCredits } from '../game/credits.ts';
import { type BankQuestion, mediaOf, problemWith } from '../game/pick.ts';
import { type QuestionSet, readSets } from '../game/sets.ts';
import { mediaDir } from './media.ts';

export interface Bank {
  questions: BankQuestion[];
  /** Everything first, and then the ones in the file of sets. */
  sets: QuestionSet[];
  /** One line for each question or file left out, and why. One mistake shouldn't stop the party. */
  problems: string[];
}

export function loadQuestions(dir: string): Bank {
  const questions: BankQuestion[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  let files: string[];
  try {
    files = readdirSync(dir).filter((name) => name.endsWith('.json'));
  } catch {
    const { sets } = readSets('[]', []);
    return { questions, sets, problems: ['The questions folder is missing'] };
  }
  const addMedia = mediaFrom(dir);
  for (const file of files.toSorted()) {
    let list: unknown;
    try {
      list = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    } catch (error) {
      problems.push(`${file}: ${error instanceof Error ? error.message : 'it cannot be read'}`);
      continue;
    }
    if (!Array.isArray(list)) {
      problems.push(`${file}: it is not a list of questions`);
      continue;
    }
    for (const [i, entry] of list.entries()) {
      const problem = problemWith(entry);
      const question = entry as BankQuestion;
      if (problem) problems.push(`${file}, question ${i + 1}: ${problem}`);
      else if (seen.has(question.id)) problems.push(`${file}: "${question.id}" is there twice`);
      else {
        seen.add(question.id);
        const whole = addMedia(question);
        if (typeof whole === 'string') problems.push(`${file}, "${question.id}": ${whole}`);
        else questions.push(whole);
      }
    }
  }
  const read = readSets(setsFile(dir), [...new Set(questions.map(({ category }) => category))]);
  problems.push(...read.problems.map((problem) => `sets/sets.json: ${problem}`));
  return { questions, sets: read.sets, problems };
}

/** A folder of questions needs no sets: without the file there is only Everything. */
function setsFile(dir: string): string {
  try {
    return readFileSync(join(dir, 'sets', 'sets.json'), 'utf8');
  } catch {
    return '[]';
  }
}

/** Puts the credit with a question that has a picture or a clip, or says why it can't be asked. */
function mediaFrom(dir: string): (question: BankQuestion) => BankQuestion | string {
  let there = new Set<string>();
  let page = '';
  try {
    there = new Set(readdirSync(mediaDir(dir)));
    page = readFileSync(join(dir, 'CREDITS.md'), 'utf8');
  } catch {
    // A folder of questions without any is fine.
  }
  const credits = readCredits(page);
  return (question) => {
    const kind = mediaOf(question);
    const file = kind && question[kind];
    if (!file) return question;
    if (!there.has(file)) return `${file} isn’t in the media folder`;
    const found = credits.get(file);
    if (!found) return `${file} isn’t in CREDITS.md`;
    const credit = creditLine(found);
    return credit ? { ...question, credit } : question;
  };
}
