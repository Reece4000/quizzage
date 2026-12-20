// Makes questions/REVIEW.md from the question files, so the page can't drift from them.
//
//   node scripts/make-review.mjs            writes questions/REVIEW.md
//   node scripts/make-review.mjs <folder>   the same for another folder

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const LEVELS = {
  1: 'most seven-year-olds get it',
  2: 'most adults get it',
  3: 'a good pub quiz question',
  4: 'hard',
  5: 'one or two teams in the room',
};

// Beside a question that one age is likely to find easier than everyone else.
const MARKS = { kids: '🧒', grandparents: '👵' };

const title = (category) => {
  const words = category.replaceAll('-', ' ');
  return words[0].toUpperCase() + words.slice(1);
};

// Markdown would otherwise read these as a new column, a tag or italics.
const cell = (text) => text.replace(/[\\|*_<>`[\]]/g, '\\$&').replaceAll('\n', ' ');

/** @param {Record<string, object[]>} bank  category to its questions */
export function renderReview(bank) {
  const categories = Object.keys(bank).sort();
  const total = categories.reduce((sum, category) => sum + bank[category].length, 0);
  const lines = [
    '# Every question, to skim',
    '',
    `${total} questions in ${categories.length} categories, easiest first. The line under a question is the fact shown at the reveal. The id links to where the answer was checked.`,
    '',
    `${MARKS.kids} marks one that the children may find easier than the adults do, and ${MARKS.grandparents} one that the grandparents may.`,
    '',
    "Don't edit this page: `node scripts/make-review.mjs` makes it from the question files. To strike or change a question, find its id in `questions/<category>.json`; [README.md](README.md) says how.",
    '',
    ...categories.map((category) => `- [${title(category)}](#${category})`),
  ];
  for (const category of categories) {
    lines.push('', `## ${title(category)}`);
    for (const [level, meaning] of Object.entries(LEVELS)) {
      const questions = bank[category].filter((q) => q.difficulty === Number(level));
      if (questions.length === 0) continue;
      lines.push('', `### ${title(category)} ${level}: ${meaning}`, '', '| Question | Right | Wrong | Id |', '| --- | --- | --- | --- |');
      for (const q of questions) {
        const mark = q.for ? `${MARKS[q.for]} ` : '';
        const question = mark + cell(q.question) + (q.fact ? `<br><sub>${cell(q.fact)}</sub>` : '');
        const number = q.id.slice(category.length + 1);
        const id = q.source ? `[${number}](${q.source.replaceAll('(', '%28').replaceAll(')', '%29')})` : number;
        lines.push(`| ${question} | **${cell(q.correct)}** | ${q.wrong.map(cell).join(' · ')} | ${id} |`);
      }
    }
  }
  return lines.join('\n') + '\n';
}

if (import.meta.main) {
  const folder = process.argv[2] ?? join(import.meta.dirname, '..', 'questions');
  const bank = {};
  for (const name of readdirSync(folder).filter((file) => file.endsWith('.json')).sort()) {
    try {
      bank[name.replace(/\.json$/, '')] = JSON.parse(readFileSync(join(folder, name), 'utf8'));
    } catch (error) {
      console.error(`${name}: this is not valid JSON, often a missing or extra comma. ${error.message}`);
      process.exit(1);
    }
  }
  writeFileSync(join(folder, 'REVIEW.md'), renderReview(bank));
  console.log(`Wrote REVIEW.md: ${Object.values(bank).flat().length} questions.`);
}
