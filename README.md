# quizzage

A Christmas quiz for a room of family or colleagues. The big screen runs the game, so nobody has to be the quiz master. Each team of 1 to 3 people plays on one phone, and joins by scanning a QR code. There's nothing to install.

![The big screen while teams join](docs/screenshots/lobby-display.png)

## Play it

1. On the laptop or TV that everyone can see, open quizzage and press **Run a quiz**. Sign in, with your password or with Google. Only you need to.
2. Give the quiz a name, or keep the one it made up. Choose what the questions are about: everything, or a set such as Christmas, or Film and TV. Then press **New game**.
3. Teams scan the code, see the name of the quiz, type a name of their own and say how many they are.
4. Press the **space bar** to start. From there the game runs itself.

| Key | |
|---|---|
| Space bar | Starts, pauses and carries on |
| Right arrow | Moves on sooner |
| M | Turns the sound off and on |

- **Turn the volume up.** The big screen has music and sound effects, and phones stay quiet. If the sound button says "Click for sound", the browser is waiting for a click or a key. To set the volume before anyone arrives, open `/sounds` at the same address.
- **Nobody has to wait for a clock.** A question ends when the last team answers. Other screens have a button on the phones, such as **Next** or **No joker this time**, and once every team has pressed it the game moves on.
- **A phone that locks, reloads or loses its connection** comes back as the same team.
- **To take a team out**, point at its name on the big screen and press ×.
- **If the big screen closes**, open quizzage again and sign in. The game is listed under **Or carry on with**.
- **A remote control** for your own phone is at `/host`. You don't need it.

## The rules

There are three rounds of 10 questions, with a speed round between them. Questions get harder through a round. A picture round comes after the first, and a music round after the second.

| Round | Right answer | Wrong answer |
|---|---|---|
| 1. Everyone scores | 15 to the quickest, then 13, 11, and 10 to every other right team | 0 |
| 2. Top three | 15, 10 and 5 to the three quickest, then 0 | −5 |
| 3. Fastest takes all | 20 to the quickest, then 0 | −10 |

No answer is always 0, so you can hold back.

![The big screen with the answer](docs/screenshots/reveal-display.png)

**Jokers.** Before each question a team can play one, without knowing what the question is. Everyone starts with two of each:

- **50/50** takes away two wrong answers.
- **Double** doubles what you get, plus or minus.
- **Thief** takes what another team gets, plus or minus.
- **Block** stops another team answering.

Jokers are secret. The big screen shows only that a team is ready, and who played what comes out with the answer. The one exception is a blocked team, whose own phone has to say so.

**Speed rounds.** Each team races to get 5 right, at its own pace. A wrong answer brings a different question, which can be answered a second later. The five quickest teams win 5, 4, 3, 2 and 1 more jokers.

**The picture round and the music round** have 6 questions each, and score like round 1. The picture or the clip is only on the big screen, and phones have the question and the answers. The clock starts once everyone can see or hear it. A clip plays over and over until the question ends, and the game's own music stops for it.

Both are on unless you switch them off where you set up a quiz. With both off, a game has five rounds instead of seven.

## The questions

There are 790, in 12 categories: four about Christmas, and the rest on books, films, history, places, science, music, screen and radio, and sport and games. Another 52 have a picture and 43 have a clip, for those two rounds. Each is graded from 1, which most seven-year-olds get, to 5, which one or two teams in the room will.

Some give one age the edge. Children get their own books, games and school work, and whoever remembers the 1950s and 1960s gets old money and the radio. Every round of 10 has at least one for each age. The last has two, and starts harder.

A quiz is about all of them, or about one of the sets in [questions/sets/sets.json](questions/sets/sets.json): Christmas, Film and TV, Music, and General knowledge.

- [questions/README.md](questions/README.md) says how to change, add or remove one, and how to make a set of your own.
- [questions/REVIEW.md](questions/REVIEW.md) lists them all with their answers, so reading it spoils the game.
- [questions/CREDITS.md](questions/CREDITS.md) says which began in the Open Trivia Database, who made each picture and clip, and under what licence.

## Put it online

Phones can then be on any network, so scanning the code is all it takes to join. Any host will do that runs Node 24.2 or newer and allows WebSockets. Build the pages with `npm run build`, then start it with `node server/main.ts`. All its settings are in [.env.example](.env.example):

- **`QUIZZAGE_URL`** is its address, for the QR code, and **`QUIZZAGE_HOST_KEY`** is your password.
- **Run one server only.** A game lives in its memory.
- **If its disk is wiped when it restarts**, set `QUIZZAGE_COPIES` to a folder that isn't. A new server then carries on with the game.
- **If it's behind a proxy**, set `QUIZZAGE_PROXIES`, so that a stranger guessing passwords can't lock you out.
- **Before you update it**, look at `/status`. `{"inUse":0}` means that nobody is playing.

### Sign in with Google

Instead of a password, the quiz master can sign in with Google. Only the accounts you list get in, and teams still need nothing but the code.

1. In the [Google Cloud console](https://console.cloud.google.com/auth/overview), set up the consent screen: any name, and **External** as the audience. It can stay in **Testing**. Quizzage asks Google only for an email address, and for that nobody has to be on Google's list of test users.
2. Under **Clients**, create one of the type **Web application**. Its authorised redirect URI is your address with `/auth/callback` behind it, such as `https://quiz.example/auth/callback`.
3. Start quizzage with these, and with `QUIZZAGE_URL`:
   - **`QUIZZAGE_GOOGLE_CLIENT_ID`** and **`QUIZZAGE_GOOGLE_CLIENT_SECRET`** are what Google gave you.
   - **`QUIZZAGE_GOOGLE_EMAILS`** is who may run a quiz, such as `you@example.com, someone.else@example.com`.

The password then no longer works, and `/host` and `/sounds` ask for Google too. If something is missing, or nobody is on the list, quizzage says so and doesn't start.

You stay signed in until you haven't used it for 30 days, or for 180 days at most, also when the server restarts. **Sign out** is under the list of games. To sign everyone out, make a new client secret. Taking an address off the list and restarting shuts out that account.

To try it on your own computer, make a second client for `http://localhost:2512/auth/callback`, and set `QUIZZAGE_URL=http://localhost:2512`.

## Run it on your own computer

You need [Node](https://nodejs.org) 24.2 or newer, and everyone on the same Wi-Fi.

```
npm install
npm start
```

It prints a link that signs you in by itself. Open it on the big screen, and keep it to yourself: whoever has it can run the game. After a crash, `npm start` again. Games from the last 12 hours carry on where they were.

If phones can't open the QR code:

- Your computer may have more than one network address. `npm start` lists the others. Set the right one, such as `QUIZZAGE_URL=http://192.168.1.20:2512 npm start`.
- Its firewall may be asking whether to let Node accept connections. Allow it.
- Guest and office Wi-Fi often stops devices from talking to each other. A phone's hotspot works.

To change things:

- **Points, times, jokers and rounds** are in [game/settings.ts](game/settings.ts). To change one for a single run: `QUIZZAGE_SETTINGS='{"answerSeconds": 30}' npm start`.
- **Port, address, password and folders** are in [.env.example](.env.example).
- **Who answered what, in what order:** `npm run report -- CODE` tells the story of a game from its log, with the four letters of the game.

## Work on it

| | |
|---|---|
| `npm run dev` | Runs it, and reloads as you change things |
| `npm run check` | Types, lint, unit tests and whole games in real browsers |
| `npm run test:load` | 60 phones at once: how long from a tap to knowing it counted |
| `npm run screenshots` | A picture of every screen, in `test-results/screenshots` |
| `node scripts/check-questions.mjs` | Whether every question and every set is in order |

The browser tests need `npx playwright install chromium webkit` once.

- `game/` holds the rules, with no I/O: a game and an event go in, a game comes out. `views.ts` decides what each screen is told, so it's where secrets are kept.
- `server/` holds the one true state. It stamps each event with a number and the time, writes it to `data/games/CODE.jsonl`, and only then tells anyone. `keep.ts` can copy that log to a second folder, so another server can carry on with the game. `sign-in.ts` is Google sign-in. `tests/google.ts` is a pretend Google to test it with.
- `web/` is the phone, the big screen and the remote. `web/src/moments.ts` is the one place on the big screen that hears each moment of a game, for sounds and movement. The game's own sounds are made in `web/src/sound/`, with no files to load, and `web/src/beats.ts` keeps them in step with the pictures.
