// Cookies that only this server can have written. What they say is in the cookie itself, so they
// outlive the server: it may be replaced in the middle of a game, and its disk with it.
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

function cookieIn(request: IncomingMessage, name: string): string | undefined {
  for (const pair of (request.headers.cookie ?? '').split(';')) {
    const at = pair.indexOf('=');
    if (at > 0 && pair.slice(0, at).trim() === name) return pair.slice(at + 1).trim();
  }
  return undefined;
}

export class SignedCookie<T extends object> {
  readonly #name: string;
  readonly #key: Buffer;
  readonly #rules: string;

  /**
   * `secure`: whether the address is https. Only then can a browser hold it to the rules of __Host-,
   * which keep other sites under the same domain from planting one.
   */
  constructor(purpose: string, secret: string, secure: boolean) {
    this.#name = `${secure ? '__Host-' : ''}quizzage-${purpose}`;
    // A key for each purpose, so that one cookie can never pass for another.
    this.#key = Buffer.from(hkdfSync('sha256', secret, '', `quizzage cookie: ${purpose}`, 32));
    this.#rules = `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  }

  #sign(body: string): Buffer {
    return createHmac('sha256', this.#key).update(body).digest();
  }

  /** For a set-cookie header. Past `until`, a time in milliseconds, it no longer counts. */
  write(value: T, until: number): string {
    const body = Buffer.from(JSON.stringify({ value, until })).toString('base64url');
    const lasts = Math.max(0, Math.floor((until - Date.now()) / 1000));
    const signed = `${body}.${this.#sign(body).toString('base64url')}`;
    return `${this.#name}=${signed}; Max-Age=${lasts}; ${this.#rules}`;
  }

  /** What it says, if this server wrote it and its time isn't up. */
  read(request: IncomingMessage): T | undefined {
    const [body = '', signature = '', ...rest] = (cookieIn(request, this.#name) ?? '').split('.');
    const given = Buffer.from(signature, 'base64url');
    const right = this.#sign(body);
    if (rest.length > 0 || given.length !== right.length || !timingSafeEqual(given, right)) {
      return undefined;
    }
    const { value, until } = JSON.parse(Buffer.from(body, 'base64url').toString()) as {
      value: T;
      until: number;
    };
    return Date.now() < until ? value : undefined;
  }

  /** For a set-cookie header that takes it away. */
  clear(): string {
    return `${this.#name}=; Max-Age=0; ${this.#rules}`;
  }
}
