// Counts what an address may only do a few times a minute, such as guess at a password.
const FORGOTTEN_MS = 60_000;

export class Tries {
  readonly #most: number;
  readonly #counts = new Map<string, number>();

  constructor(most: number) {
    this.#most = most;
  }

  spent(address: string): boolean {
    return (this.#counts.get(address) ?? 0) >= this.#most;
  }

  count(address: string): void {
    const before = this.#counts.get(address) ?? 0;
    this.#counts.set(address, before + 1);
    if (before === 0) setTimeout(() => this.#counts.delete(address), FORGOTTEN_MS).unref();
  }
}
