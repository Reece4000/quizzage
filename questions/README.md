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
- `picture` or `music` is for the picture round or the music round. See [With a picture or a clip](#with-a-picture-or-a-clip).
- Two questions with the same `source` are taken to be about the same thing. When one of them has a picture or a clip, a game won't also ask the other, unless it has run out.

## Remove one

Delete it, from `{` to `}`, and its comma. Every category needs at least 5 questions at each difficulty, so put another in its place. To do with fewer, lower `atLeastPerDifficulty` at the top of `scripts/check-questions.mjs`.

## With a picture or a clip

Put the file in [media/](media/), and name it in the question, under `question`:

```json
  "picture": "robin.jpg",
```

```json
  "music": "jingle-bells.mp3",
```

- The question is then only for the picture round or the music round. It doesn't count towards the 5 at each difficulty.
- A picture is a `.jpg`, `.png` or `.webp` of up to 400 KB. About 1300 pixels wide is plenty for a television.
- A clip is an `.mp3` of up to 500 KB. Between 10 and 20 seconds is best, and it should start at once. It plays over and over until the question ends.
- File names are in small letters, with hyphens for spaces. Nobody playing sees them.
- **It must be free to use**, because this repository is public: public domain, CC0, CC BY or CC BY-SA. Read the licence on the file's own page. For a clip, both the tune and the recording have to be free. A photo of a film, a poster or a chart song never is.
- Add a line for it to the tables in [CREDITS.md](CREDITS.md), with who made it, its licence and what you changed. The display thanks whoever made it when the answer is shown, if the licence asks for that.
- A round has 6, so a set needs 6 pictures to have a picture round and 6 clips to have a music round. With fewer, its switch is off and says so.

`node scripts/check-questions.mjs` says if a file is missing, too big, not in CREDITS.md, or not used by any question.

The carols are played by the game's own band, from the notes in [scripts/clips.mjs](../scripts/clips.mjs). To make them again, or a new one, you need [ffmpeg](https://ffmpeg.org): `node scripts/make-clips.mjs ffmpeg jingle-bells`.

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
