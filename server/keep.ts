// Keeps copies of the logs in a second folder, for a server whose own disk doesn't outlive it.
// That folder may be far away and slow, so nobody waits for it: a log is on the disk here first, and
// is copied on the side.
import { statSync, writeFileSync } from 'node:fs';
import { access, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export class Keeper {
  readonly #copies: string;
  readonly #dir: string;
  readonly #everyMs: number;
  readonly #changed = new Set<string>();
  #timer: NodeJS.Timeout | undefined;
  #saving: Promise<void> | undefined;

  /** `copies`: the folder to keep them in. `dir`: the folder the logs are in here. */
  constructor(copies: string, dir: string, everyMs = 2000) {
    this.#copies = copies;
    this.#dir = dir;
    this.#everyMs = everyMs;
  }

  /** How much of this log is here. A log only ever grows, so the longer of two is the newer one. */
  #here(file: string): number {
    return statSync(join(this.#dir, file), { throwIfNoEntry: false })?.size ?? 0;
  }

  /** Brings back a log, if the copy has more of it than there is here. */
  async bringBack(file: string): Promise<void> {
    let copy: Buffer;
    try {
      copy = await readFile(join(this.#copies, file));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      // No such game, or is the whole folder out of reach? Then this throws.
      return access(this.#copies);
    }
    // Looked at and written in one go, so that nothing is added to it in between.
    if (copy.length > this.#here(file)) writeFileSync(join(this.#dir, file), copy, { mode: 0o600 });
    return undefined;
  }

  /** Brings back every log that changed within this long. */
  async bringBackRecent(withinMs: number): Promise<void> {
    const files = (await readdir(this.#copies)).filter((file) => /^[A-Z]{4}\.jsonl$/.test(file));
    await Promise.all(
      files.map(async (file) => {
        const { mtimeMs, size } = await stat(join(this.#copies, file));
        if (Date.now() - mtimeMs <= withinMs && size > this.#here(file)) await this.bringBack(file);
      }),
    );
  }

  /** There is more in this log. It's copied within a few seconds, with whatever else is new. */
  changed(file: string): void {
    this.#changed.add(file);
    this.#timer ??= setTimeout(() => void this.save(), this.#everyMs);
  }

  /** Copies everything that has changed. One that fails is tried again the next time. */
  async save(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    // One copy at a time, so that an older one never lands on top of a newer one.
    await this.#saving;
    const files = [...this.#changed];
    this.#changed.clear();
    this.#saving = Promise.all(files.map((file) => this.#copy(file))).then(() => undefined);
    await this.#saving;
  }

  async #copy(file: string): Promise<void> {
    try {
      await writeFile(join(this.#copies, file), await readFile(join(this.#dir, file)));
    } catch (error) {
      console.error(`Can't keep a copy of ${file}:`, error instanceof Error ? error.message : error);
      this.changed(file);
    }
  }

  /** Copies what is left, and stops. */
  async close(): Promise<void> {
    await this.save();
    clearTimeout(this.#timer);
  }
}
