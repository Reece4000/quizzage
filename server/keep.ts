// Keeps the logs of games in a Google Cloud Storage bucket, for a server whose own disk doesn't
// outlive it. Nobody waits for this: a log is on the disk here first, and is copied on the side.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const FOLDER = 'games/';
const METADATA =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

export interface Bucket {
  name: string;
  /** Only tests change these. */
  api?: string;
  token?: () => Promise<string>;
  everyMs?: number;
}

/** A pass to the bucket, from the computer this runs on, kept until shortly before it runs out. */
function passFromGoogle(): () => Promise<string> {
  let pass = { token: '', until: 0 };
  return async () => {
    if (Date.now() < pass.until) return pass.token;
    const response = await fetch(METADATA, {
      headers: { 'metadata-flavor': 'Google' },
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error(`No pass to the bucket: ${response.status}`);
    const { access_token: token, expires_in: seconds } = (await response.json()) as {
      access_token: string;
      expires_in: number;
    };
    pass = { token, until: Date.now() + (seconds - 120) * 1000 };
    return token;
  };
}

export class Keeper {
  readonly #api: string;
  readonly #name: string;
  readonly #token: () => Promise<string>;
  readonly #everyMs: number;
  readonly #dir: string;
  readonly #changed = new Set<string>();
  #timer: NodeJS.Timeout | undefined;
  #saving: Promise<void> | undefined;

  /** `dir`: the folder the logs are in here. */
  constructor(bucket: Bucket, dir: string) {
    this.#api = bucket.api ?? 'https://storage.googleapis.com';
    this.#name = encodeURIComponent(bucket.name);
    this.#token = bucket.token ?? passFromGoogle();
    this.#everyMs = bucket.everyMs ?? 5000;
    this.#dir = dir;
  }

  async #ask(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await fetch(this.#api + path, {
      ...init,
      headers: { authorization: `Bearer ${await this.#token()}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`The bucket said ${response.status}`);
    return response;
  }

  /** Brings back the logs that changed within this long. */
  async bringBack(withinMs: number): Promise<void> {
    const recent: string[] = [];
    let page = '';
    do {
      const fields = 'fields=nextPageToken,items(name,updated)';
      const query = `prefix=${encodeURIComponent(FOLDER)}&${fields}${page && `&pageToken=${page}`}`;
      const response = await this.#ask(`/storage/v1/b/${this.#name}/o?${query}`);
      const { items = [], nextPageToken = '' } = (await response.json()) as {
        items?: { name: string; updated: string }[];
        nextPageToken?: string;
      };
      for (const { name, updated } of items) {
        const file = name.slice(FOLDER.length);
        if (Date.now() - Date.parse(updated) > withinMs || !/^[A-Z]{4}\.jsonl$/.test(file)) continue;
        recent.push(file);
      }
      page = encodeURIComponent(nextPageToken);
    } while (page);
    await Promise.all(
      recent.map(async (file) => {
        const name = encodeURIComponent(FOLDER + file);
        const response = await this.#ask(`/storage/v1/b/${this.#name}/o/${name}?alt=media`);
        await writeFile(join(this.#dir, file), Buffer.from(await response.arrayBuffer()), {
          mode: 0o600,
        });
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
      const body = await readFile(join(this.#dir, file));
      const name = encodeURIComponent(FOLDER + file);
      const path = `/upload/storage/v1/b/${this.#name}/o?uploadType=media&name=${name}`;
      await this.#ask(path, { method: 'POST', body });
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
