// Signs the quiz master in with Google, where the settings ask for it instead of the password. Only
// addresses on the list get in. Teams never come here.
//
// It's the authorization code flow of OpenID Connect, with state, nonce and PKCE. Nothing about it
// is kept on the server: see cookies.ts.
import type { IncomingMessage, ServerResponse } from 'node:http';
import * as openid from 'openid-client';
import { CODE, type SignInProblem, type SignInStatus } from '../game/protocol.ts';
import type { GoogleSettings } from './config.ts';
import { SignedCookie } from './cookies.ts';
import { pathOf } from './files.ts';
import { Tries } from './tries.ts';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** To choose an account, and to find the phone that says yes to it. */
const ATTEMPT_MS = 10 * MINUTE_MS;
/** Someone who comes back within this long is still signed in, and has as long again. */
const SESSION_MS = 30 * DAY_MS;
/** But not for ever. */
const LONGEST_SESSION_MS = 180 * DAY_MS;
/** Each asks something of Google. Signing in takes two. */
const MAX_TRIES_PER_MINUTE = 20;
/** Google is quick, and someone is waiting. */
const GOOGLE_WITHIN_S = 10;

/** A sign-in that has gone to Google and isn't back yet. */
interface Attempt {
  state: string;
  nonce: string;
  verifier: string;
  next: string;
}
interface Session {
  email: string;
  /** When they signed in. */
  since: number;
}
type Problem = NonNullable<SignInStatus['problem']>;

class Refused extends Error {
  readonly problem: Problem;
  constructor(why: SignInProblem, email?: string) {
    super(why);
    this.problem = { why, ...(email && { email }) };
  }
}

/**
 * The form two addresses share when they are one mailbox. Gmail takes no notice of dots, or of
 * anything after a +, and googlemail.com is the same place. Others have rules of their own.
 */
export function mailbox(email: string): string {
  const plain = email.trim().toLowerCase();
  const at = plain.lastIndexOf('@');
  const domain = plain.slice(at + 1);
  if (at < 1 || !['gmail.com', 'googlemail.com'].includes(domain)) return plain;
  return `${plain.slice(0, at).replace(/\+.*$/, '').replaceAll('.', '')}@gmail.com`;
}

/** Where to go once signed in. Only ever one of our own pages for the quiz master. */
const pageAfter = (asked: string | null | undefined) =>
  asked && /^\/(screen|host|sounds)(\/[a-z]{4})?$/i.test(asked) ? asked : '/screen';

/** Whether a page is only for the quiz master. Anyone may watch a game whose code they know. */
export function isForQuizMaster(path: string): boolean {
  const [, page, code = ''] = path.split('/');
  return page === 'host' || page === 'sounds' || (page === 'screen' && !CODE.test(code.toUpperCase()));
}

export class GoogleSignIn {
  readonly #settings: GoogleSettings;
  readonly #origin: string;
  readonly #allowed: Set<string>;
  readonly #attempt: SignedCookie<Attempt>;
  readonly #session: SignedCookie<Session>;
  readonly #problem: SignedCookie<Problem>;
  readonly #tries = new Tries(MAX_TRIES_PER_MINUTE);
  #google: Promise<openid.Configuration> | undefined;

  /** `url`: the address of this server, as Google and everyone else knows it. */
  constructor(settings: GoogleSettings, url: string) {
    this.#settings = settings;
    this.#origin = new URL(url).origin;
    this.#allowed = new Set(settings.emails.map(mailbox));
    const cookie = <T extends object>(purpose: string) =>
      new SignedCookie<T>(purpose, settings.clientSecret, this.#origin.startsWith('https:'));
    this.#attempt = cookie('attempt');
    this.#session = cookie('session');
    this.#problem = cookie('problem');
  }

  /** Looked up each time, so whoever is taken off the list is out as soon as the server has it. */
  #sessionOf(request: IncomingMessage): Session | undefined {
    const session = this.#session.read(request);
    return session && this.#allowed.has(mailbox(session.email)) ? session : undefined;
  }

  isSignedIn(request: IncomingMessage): boolean {
    return this.#sessionOf(request) !== undefined;
  }

  /** From one of our own pages. A browser sends our cookies along whichever site's page is asking. */
  #isOurs(request: IncomingMessage): boolean {
    return request.headers.origin === this.#origin;
  }

  /** Whether whoever opens this WebSocket may run games. */
  mayRun(request: IncomingMessage): boolean {
    return this.#isOurs(request) && this.isSignedIn(request);
  }

  /** Answers a request, if it's about signing in. */
  handle(request: IncomingMessage, response: ServerResponse, address: string): boolean {
    switch (`${request.method} ${pathOf(request)}`) {
      case 'GET /auth/status':
        this.#status(request, response);
        return true;
      case 'POST /auth/logout':
        this.#signOut(request, response);
        return true;
      case 'GET /auth/login':
        void this.#answer(request, response, address, (asked) => this.#toGoogle(asked));
        return true;
      case 'GET /auth/callback':
        void this.#answer(request, response, address, (...back) => this.#fromGoogle(...back));
        return true;
      default:
        return false;
    }
  }

  #status(request: IncomingMessage, response: ServerResponse): void {
    const session = this.#sessionOf(request);
    const problem = this.#problem.read(request);
    const cookies: string[] = [];
    if (session) {
      // As long again each time a page opens, so that it hardly ever runs out during a game.
      const until = Math.min(Date.now() + SESSION_MS, session.since + LONGEST_SESSION_MS);
      cookies.push(this.#session.write(session, until));
    }
    if (problem) cookies.push(this.#problem.clear());
    response.setHeader('set-cookie', cookies);
    sendStatus(response, {
      google: `${this.#origin}/auth/login`,
      signedIn: session !== undefined,
      problem: session ? null : (problem ?? null),
    });
  }

  #signOut(request: IncomingMessage, response: ServerResponse): void {
    if (!this.#isOurs(request)) {
      response.writeHead(403).end();
      return;
    }
    response.writeHead(204, { 'set-cookie': this.#session.clear() }).end();
  }

  /** Goes on to where a step leads, or back to the page with what went wrong. */
  async #answer(
    request: IncomingMessage,
    response: ServerResponse,
    address: string,
    step: (asked: URLSearchParams, attempt?: Attempt) => Promise<{ to: string; cookies: string[] }>,
  ): Promise<void> {
    const asked = new URLSearchParams((request.url ?? '').split('?')[1]);
    const attempt = this.#attempt.read(request);
    const go = (to: string, cookies: string[]) =>
      response
        .writeHead(302, {
          location: to,
          'set-cookie': cookies,
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
        })
        .end();
    try {
      if (this.#tries.spent(address)) throw new Refused('too-many-tries');
      this.#tries.count(address);
      const { to, cookies } = await step(asked, attempt);
      go(to, cookies);
    } catch (error) {
      const refused = error instanceof Refused ? error : new Refused('failed');
      // Without the address of whoever it was: a log is no place for it.
      console.error('Nobody was signed in:', refused === error ? refused.message : reasonOf(error));
      go(pageAfter(asked.get('next') ?? attempt?.next), [
        this.#attempt.clear(),
        this.#problem.write(refused.problem, Date.now() + MINUTE_MS),
      ]);
    }
  }

  /** What Google says about itself: where to send people, and where its keys are. */
  #provider(): Promise<openid.Configuration> {
    const { issuer, clientId, clientSecret } = this.#settings;
    this.#google ??= openid
      .discovery(new URL(issuer), clientId, clientSecret, undefined, {
        timeout: GOOGLE_WITHIN_S,
        execute: [
          // Left out, the library trusts an ID token for coming straight from Google.
          openid.enableNonRepudiationChecks,
          // For the pretend Google in the tests.
          ...(issuer.startsWith('http://localhost:') ? [openid.allowInsecureRequests] : []),
        ],
      })
      .catch((error: unknown) => {
        // The next person to sign in asks again.
        this.#google = undefined;
        throw error;
      });
    return this.#google;
  }

  get #callback(): string {
    return `${this.#origin}/auth/callback`;
  }

  async #toGoogle(asked: URLSearchParams) {
    const attempt: Attempt = {
      state: openid.randomState(),
      nonce: openid.randomNonce(),
      verifier: openid.randomPKCECodeVerifier(),
      next: pageAfter(asked.get('next')),
    };
    const to = openid.buildAuthorizationUrl(await this.#provider(), {
      redirect_uri: this.#callback,
      scope: 'openid email',
      state: attempt.state,
      nonce: attempt.nonce,
      code_challenge: await openid.calculatePKCECodeChallenge(attempt.verifier),
      code_challenge_method: 'S256',
      // Always, so that someone with the wrong account can choose another.
      prompt: 'select_account',
    });
    return { to: to.href, cookies: [this.#attempt.write(attempt, Date.now() + ATTEMPT_MS)] };
  }

  async #fromGoogle(asked: URLSearchParams, attempt?: Attempt) {
    // It took too long, it was used before, or it didn't start in this browser.
    if (!attempt || asked.get('state') !== attempt.state) throw new Refused('expired');
    if (asked.get('error') === 'access_denied') throw new Refused('cancelled');
    // Checks the signature of the ID token, who it's from, who it's for, its time and its nonce.
    const tokens = await openid.authorizationCodeGrant(
      await this.#provider(),
      new URL(`${this.#callback}?${asked}`),
      {
        expectedState: attempt.state,
        expectedNonce: attempt.nonce,
        pkceCodeVerifier: attempt.verifier,
        idTokenExpected: true,
      },
    );
    const claims = tokens.claims();
    const email = claims?.email;
    if (typeof email !== 'string') throw new Refused('failed');
    if (claims?.email_verified !== true) throw new Refused('unverified', email);
    if (!this.#allowed.has(mailbox(email))) throw new Refused('not-allowed', email);
    const session = this.#session.write({ email, since: Date.now() }, Date.now() + SESSION_MS);
    return {
      to: attempt.next,
      cookies: [session, this.#attempt.clear(), this.#problem.clear()],
    };
  }
}

/** Enough to find out what went wrong, and nothing that Google said about anyone. */
function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  // Such as invalid_client, when the client secret is wrong.
  const { error: named } = error as { error?: unknown };
  return typeof named === 'string' && /^[a-z_]{1,40}$/.test(named)
    ? `${error.message}: ${named}`
    : error.message;
}

/** How to sign in here, for a page that is about to ask. */
export function sendStatus(response: ServerResponse, status: SignInStatus): void {
  response
    .writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    .end(JSON.stringify(status));
}
