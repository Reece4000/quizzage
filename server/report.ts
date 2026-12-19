// Who answered what, in what order, from the log of a game: npm run report -- CODE
import { join } from 'node:path';
import type { CreatedEvent } from '../game/types.ts';
import { readConfig } from './config.ts';
import { readLog, rebuild } from './log.ts';
import { report } from './story.ts';

const code = process.argv[2]?.toUpperCase();
if (!code) {
  console.error('Which game? npm run report -- CODE');
  process.exit(1);
}
const { lines } = readLog(join(readConfig(process.env).dataDir, 'games', `${code}.jsonl`));
rebuild(lines);
console.log(report(lines as [CreatedEvent, ...typeof lines]));
