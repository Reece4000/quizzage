// Reads the question bank: every questions/<category>.json, checked question by question, and the
// sets they make, from questions/sets/sets.json.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type BankQuestion, problemWith } from '../game/pick.ts';
import { type QuestionSet, readSets } from '../game/sets.ts';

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
        questions.push(question);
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
