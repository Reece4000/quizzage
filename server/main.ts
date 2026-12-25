// Starts quizzage: node server/main.ts, or npm start.
import { networkAddresses, readConfig } from './config.ts';
import { loadQuestions } from './questions.ts';
import { startServer } from './server.ts';

try {
  const config = readConfig(process.env);
  const { questions, problems } = loadQuestions(config.questionsDir);
  const { port, url, hostKey, close } = await startServer(config);
  // A key someone chose is theirs to know. One made up here has to be shown somewhere.
  const madeUp = hostKey !== undefined && !config.hostKey;
  const key = madeUp ? `#key=${hostKey}` : '';
  const how = config.google
    ? 'Sign in with Google, with an account that’s in QUIZZAGE_GOOGLE_EMAILS.'
    : 'Sign in with your password (QUIZZAGE_HOST_KEY).';

  console.log(`
  quizzage is running.

  Open this on the screen everyone can see:  http://localhost:${port}/screen${key}

  ${madeUp ? 'Keep the link to yourself: whoever has it runs the game.' : how}
  A remote control for a phone, if you want one: ${url}/host${key}
  ${config.publicUrl ? `Phones join at ${url}` : 'Phones must be on the same Wi-Fi as this computer.'}
  ${questions.length} questions, from ${config.questionsDir}
`);
  for (const problem of problems) console.warn(`  Left out: ${problem}`);
  const others = networkAddresses().slice(1);
  if (!config.publicUrl && others.length > 0) {
    console.log(`  If phones can't open the QR code, set QUIZZAGE_URL. This computer is also at:`);
    for (const address of others) console.log(`    http://${address}:${port}`);
  }

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void close().then(() => process.exit(0)));
  }
} catch (error) {
  const { code, message } = error as NodeJS.ErrnoException;
  if (code === 'EADDRINUSE') {
    console.error(`Something is already using that port. Try another: PORT=2513 npm start`);
  } else if (code === 'ENOENT' && message.includes('dist')) {
    console.error('The pages have not been built yet. Use npm start, which does that first.');
  } else console.error(message);
  process.exit(1);
}
