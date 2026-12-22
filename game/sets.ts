// The sets of questions a quiz can be made from. A set is a name for some of the categories, and
// they are written by hand in questions/sets/sets.json. Everything is always there, and isn't in it.

/** What a set is called, on every screen. */
export interface SetLabel {
  id: string;
  name: string;
  emoji: string;
}

export interface QuestionSet extends SetLabel {
  categories: string[];
}

/** The set a quiz has when nobody chose one. */
export const EVERYTHING: SetLabel = { id: 'everything', name: 'Everything', emoji: '🎁' };

const MAX_SET_NAME = 24;

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

function problemWithSet(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) return 'it is not a set';
  const set = value as Record<string, unknown>;
  if (typeof set.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(set.id) || set.id.length > 40) {
    return '"id" must be small letters, with hyphens for spaces, such as "film-and-tv"';
  }
  if (!isText(set.name) || set.name.length > MAX_SET_NAME) {
    return `"name" must be text, of ${MAX_SET_NAME} characters at most`;
  }
  if (!isText(set.emoji)) return '"emoji" is missing or empty';
  const { categories } = set;
  if (!Array.isArray(categories) || categories.length === 0 || !categories.every(isText)) {
    return '"categories" must be a list, such as ["music", "christmas-music"]';
  }
  return undefined;
}

/**
 * Reads the file of sets, given the categories there are. Everything comes first. A set with a
 * mistake in it is left out, and one that names a category there isn't goes without that one.
 */
export function readSets(
  file: string,
  all: string[],
): { sets: QuestionSet[]; problems: string[] } {
  const sets: QuestionSet[] = [{ ...EVERYTHING, categories: all }];
  const problems: string[] = [];
  let list: unknown;
  try {
    list = JSON.parse(file);
  } catch (error) {
    const why = error instanceof Error ? error.message : '';
    return { sets, problems: [`not valid JSON, often a missing or extra comma. ${why}`] };
  }
  if (!Array.isArray(list)) return { sets, problems: ['it must be one list, from [ to ]'] };
  for (const [i, entry] of list.entries()) {
    const problem = problemWithSet(entry);
    if (problem) {
      problems.push(`set ${i + 1}: ${problem}`);
      continue;
    }
    const { id, name, emoji, categories } = entry as QuestionSet;
    if (sets.some((set) => set.id === id)) {
      problems.push(`set ${i + 1}: there is already a set with the id "${id}"`);
      continue;
    }
    for (const category of categories) {
      if (!all.includes(category)) problems.push(`${id}: there is no category "${category}"`);
    }
    sets.push({ id, name, emoji, categories });
  }
  return { sets, problems };
}
