// Who made each picture and clip, read from the table in questions/CREDITS.md, so that the page people
// read and what the display says can't differ. A row, with the name of the file first:
//
// | robin.jpg | [A robin in the snow](https://its-page) | Jane Doe | [CC BY 4.0](https://...) | Cropped |
export interface Credit {
  file: string;
  /** Its page, where the licence was read. Empty for one of our own. */
  page: string;
  by: string;
  licence: string;
}

/** What a licence can be. The first two, and our own, ask for nothing. */
export const LICENCES = /^(Public domain|CC0( 1\.0)?|Our own|CC BY(-SA)? \d\.\d( [A-Z]{2})?)$/;

const FILE = /^[a-z0-9-]+\.[a-z0-9]+$/;
const LINK = /^\[(.*)\]\((\S+)\)$/;

export function readCredits(page: string): Map<string, Credit> {
  const credits = new Map<string, Credit>();
  for (const line of page.split('\n')) {
    if (!line.startsWith('|')) continue;
    // A | inside a name is written \|.
    const cells = line.split(/(?<!\\)\|/).map((cell) => cell.replaceAll('\\|', '|').trim());
    const [, file = '', what = '', by = '', licence = ''] = cells;
    if (!FILE.test(file)) continue;
    credits.set(file, {
      file,
      page: LINK.exec(what)?.[2] ?? '',
      by,
      licence: LINK.exec(licence)?.[1] ?? licence,
    });
  }
  return credits;
}

/** What the display says at the reveal. Undefined when the licence doesn't ask for it. */
export const creditLine = ({ by, licence }: Credit): string | undefined =>
  licence.startsWith('CC BY') ? `${by}, ${licence}` : undefined;
