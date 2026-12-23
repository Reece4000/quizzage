# The questions

One file for each category. Open it, change what you like, then run:

```
node scripts/make-review.mjs
node scripts/check-questions.mjs
```

The first remakes [REVIEW.md](REVIEW.md), the page to skim. The second checks everything and names any question with a problem. Commit the question file and REVIEW.md together.

Both need Node 24.2 or newer. On an older one they do nothing and say nothing, so if you see no message, check `node --version`.

## Change one

Find its id in `<category>.json` and edit the text between the quotes. `christmas-films-003` is in `christmas-films.json`.

## Add one

Copy a whole question, from `{` to `}`, paste it below another, and change every line:

```json
{
  "id": "christmas-films-043",
  "category": "christmas-films",
  "difficulty": 2,
  "question": "In Home Alone, which city does the family fly to, leaving one son behind?",
  "correct": "Paris",
  "wrong": ["London", "Rome", "Madrid"],
  "fact": "One line to show with the answer. Leave this line out if you have none.",
  "source": "https://where-you-checked-it"
}
```

- Give it the next free number, and a comma between it and its neighbours. The last one in the file has no comma after it.
- The order in the file doesn't matter, and the game shuffles the answers.
- `fact` and `source` can be left out.
- `for` is for a question that one age finds easier than the rest do. See [For one age](#for-one-age).
- Most characters: 110 in a question, 30 in an answer, 140 in a fact.

## Remove one

Delete it, from `{` to `}`, and its comma. Every category needs at least 5 questions at each difficulty, so put another in its place. To do with fewer, lower `atLeastPerDifficulty` at the top of `scripts/check-questions.mjs`.

## Sets

Whoever sets up a quiz chooses what it's about. **Everything** is always there and has every category. The other sets are in [sets/sets.json](sets/sets.json), and each is a name for some of the categories:

```json
{
  "id": "film-and-tv",
  "name": "Film and TV",
  "emoji": "🎬",
  "categories": ["films", "screen-and-radio", "christmas-films"]
}
```

- **To add one**, copy a whole set, from `{` to `}`, paste it below another with a comma between them, and change every line. Reload the page where a quiz is set up, and it's there to choose. They're listed in the order of the file.
- **To change one**, edit its lines. To remove one, delete it and its comma.
- `id` is in small letters, with hyphens for spaces, and no two are the same. `name` has 24 characters at most.
- `categories` are the names of the question files, without `.json`. A category can be in any number of sets.
- A set needs enough for a whole game: 40 questions, with at least 10 of them at difficulty 1 or 2 for the speed rounds. One with fewer is listed, but can't be chosen. With only just enough, two games will share most of their questions.

`node scripts/check-questions.mjs` checks the sets too, and lists how many questions each has at each difficulty.

## Difficulty

| | |
| --- | --- |
| 1 | Most seven-year-olds get it |
| 2 | Most adults get it |
| 3 | A good pub quiz question |
| 4 | Hard |
| 5 | One or two teams in the room |

## For one age

Some questions are hard for most of the room and easy for one age. They have one more line, under `wrong`:

```json
  "for": "kids",
```

- `"kids"`: children from about 7 to 12 have the edge, such as with a book or a game of theirs, or something from school.
- `"grandparents"`: somebody who grew up in Britain in the 1950s and 1960s has it, such as with old money or the radio.
- Leave the line out when the question is for everyone.
- `difficulty` is still how hard it is for the whole room.

The last round starts at difficulty 2 and has two of each. The other rounds of 10 start at 1 and have one of each. Speed rounds don't look at it. To change how many, see `forEachAgeInLastRound` and `forEachAgeInOtherRounds` in [game/settings.ts](../game/settings.ts). Nobody playing sees the mark.

## A good one

- One answer is right beyond argument, and still will be next year.
- The three wrong ones are tempting, the same kind of thing and about as long.
- Nothing to upset a child, or to spoil Father Christmas.
- In your own words, and checked: this repository is public. [CREDITS.md](CREDITS.md) lists the questions that began somewhere else.

## A new category

Add a file named in small letters with hyphens, such as `sport-and-games.json`, with 5 questions at each difficulty. The category in each question is the file name without `.json`. It's in Everything at once. Add it to any other [set](#sets) it belongs in.
