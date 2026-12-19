// What a browser remembers. A phone that refuses to remember can still play, until it reloads.
const forNow = new Map<string, string>();

export function remember(name: string, value: string): void {
  forNow.set(name, value);
  try {
    localStorage.setItem(`quizzage:${name}`, value);
  } catch {
    // A private window, perhaps.
  }
}

export function recall(name: string): string | null {
  try {
    return localStorage.getItem(`quizzage:${name}`) ?? forNow.get(name) ?? null;
  } catch {
    return forNow.get(name) ?? null;
  }
}

export function forget(name: string): void {
  forNow.delete(name);
  try {
    localStorage.removeItem(`quizzage:${name}`);
  } catch {
    // Nothing was kept.
  }
}
