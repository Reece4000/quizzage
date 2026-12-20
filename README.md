# quizzage

A Christmas quiz for a room of family or colleagues. One screen everyone can see is the quiz master. Each team of 1 to 3 people plays on one phone, and joins by scanning a QR code. There's nothing to install on the phones.

![The shared display during a question](docs/screenshots/question-display.png)

## Run it

There are two ways. **Online**, phones can be on any network, so joining is only a scan. [infra/README.md](infra/README.md) puts it on Google Cloud. Then open its address on the big screen, press **Run a quiz** and sign in with your password. Teams never need one.

**On your own computer**, you need [Node](https://nodejs.org) 24.2 or newer, and everyone on the same Wi-Fi.

```
npm install
npm start
```

It prints a link. Open it on the laptop or TV that everyone can see. Keep the link to yourself: whoever has it can run the game.

Turn the volume up: the display has music and sound effects, and phones stay quiet. The **M** key turns the sound off and on. If the sound button says "Click for sound", the browser is waiting for a click or a key. To set the volume before a game, open `/sounds` at the same address and try them all.

If phones can't open the QR code:

- Your computer may have more than one network address. `npm start` lists the others. Set the right one, such as `QUIZZAGE_URL=http://192.168.1.20:2512 npm start`.
- Its firewall may be asking whether to let Node accept connections. Allow it.
- Guest and office Wi-Fi often stops devices from talking to each other. A phone's hotspot works.

## Play it

1. Give the quiz a name, or keep the one it made up, and press **New game**. Teams see the name when they join.
2. Teams scan the code, type a name and say how many they are.
3. Press the **space bar** to start. The game then runs itself, and the space bar pauses it. The **right arrow** moves on sooner.
4. There are three rounds of 10 questions, with a speed round between them. Questions get harder through a round.
5. Nobody has to wait for a clock. A question ends when the last team answers, and the other screens have a button on the phones, such as **Next** or **No joker this time**. Once every team has pressed it, the game moves on.

The order in which answers arrive decides the points:

| Round | Right answer | Wrong answer |
|---|---|---|
| 1. Everyone scores | 15 to the quickest, then 13, 11, and 10 to every other right team | 0 |
| 2. Top three | 15, 10 and 5 to the three quickest, then 0 | −5 |
| 3. Fastest takes all | 20 to the quickest, then 0 | −10 |

No answer is always 0, so you can hold back.

Before each question a team can play one **joker**, without knowing what the question is. Everyone starts with two of each:

- **50/50** takes away two wrong answers.
- **Double** doubles what you get, plus or minus.
- **Thief** takes what another team gets, plus or minus.
- **Block** stops another team answering.

Jokers are secret. The display shows only that a team is ready, and who played what comes out with the answer. The one exception is a blocked team, whose own phone has to say so.

In a **speed round** each team races to get 5 right, at its own pace. A wrong answer brings a different question, which can be answered a second later. The five quickest teams win 5, 4, 3, 2 and 1 more jokers.

A phone that locks, reloads or loses its connection comes back as the same team. To take a team out, point at its name on the display and press ×.

## More

- **A remote.** `npm start` also prints a link to a remote control for a phone. You don't need it.
- **Who answered what, in what order.** `npm run report -- CODE` tells the story of a game from its log, with the four letters of the game.
- **After a crash or a restart**, `npm start` again. Games from the last 12 hours carry on where they were.
- **Questions** are in [questions/](questions/README.md), one file for each category.
- **Points, times and jokers** are all in [game/settings.ts](game/settings.ts). To change one for a single run: `QUIZZAGE_SETTINGS='{"answerSeconds": 30}' npm start`.
- **Port, address, password and folders** are in [.env.example](.env.example).

## Work on it

| | |
|---|---|
| `npm run dev` | Runs it, and reloads as you change things |
| `npm run check` | Types, lint, unit tests and whole games in real browsers |
| `npm run test:load` | 60 phones at once: how long from a tap to knowing it counted |
| `npm run screenshots` | A picture of every screen, in `test-results/screenshots` |

The browser tests need `npx playwright install chromium webkit` once.

- `game/` holds the rules, with no I/O: a game and an event go in, a game comes out. `views.ts` decides what each screen is told, so it's where secrets are kept.
- `server/` holds the one true state. It stamps each event with a number and the time, writes it to `data/games/CODE.jsonl`, and only then tells anyone.
- `web/` is the phone, the display and the remote. `web/src/moments.ts` is the one place on the display that hears each moment of a game, for sounds and movement. The sounds are made in `web/src/sound/`, with no files to load, and `web/src/beats.ts` keeps them in step with the pictures.
