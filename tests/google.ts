// A pretend Google to sign in with: the parts of OpenID Connect that the server uses, as strict as
// the real one about codes, secrets and PKCE. A test can make it lie in its ID tokens.
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const CLIENT_ID = 'client-for-tests.apps.example';
const CLIENT_SECRET = 'a client secret for tests';

export const QUIZ_MASTER = 'quiz.master@example.com';
export const SOMEONE_ELSE = 'someone.else@example.com';

interface Asked {
  email: string;
  nonce: string;
  challenge: string;
  redirectUri: string;
}

const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

export class FakeGoogle {
  readonly clientSecret = CLIENT_SECRET;
  /** Put over what the next ID tokens say. */
  lies: Record<string, unknown> = {};
  /** Signs the next ID tokens with a key that isn't Google's. */
  forged = false;
  /** Can't be reached. */
  down = false;
  /** How often it was asked for a token. */
  exchanges = 0;
  readonly #server = createServer((request, response) => void this.#answer(request, response));
  readonly #keys = pair();
  readonly #strangers = pair();
  readonly #codes = new Map<string, Asked>();

  static async start(): Promise<FakeGoogle> {
    const google = new FakeGoogle();
    google.#server.listen(0);
    await once(google.#server, 'listening');
    return google;
  }

  get issuer(): string {
    return `http://localhost:${(this.#server.address() as AddressInfo).port}`;
  }

  /** What to start a server with, so that it signs in here. */
  env(emails = QUIZ_MASTER) {
    return {
      QUIZZAGE_GOOGLE_CLIENT_ID: CLIENT_ID,
      QUIZZAGE_GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
      QUIZZAGE_GOOGLE_EMAILS: emails,
      QUIZZAGE_GOOGLE_ISSUER: this.issuer,
    };
  }

  async close(): Promise<void> {
    this.#server.closeAllConnections();
    this.#server.close();
    await once(this.#server, 'close');
  }

  async #answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', this.issuer);
    const json = (status: number, body: object) =>
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (this.down) return void response.writeHead(503).end();
    switch (url.pathname) {
      case '/.well-known/openid-configuration':
        return void json(200, {
          issuer: this.issuer,
          authorization_endpoint: `${this.issuer}/choose`,
          token_endpoint: `${this.issuer}/token`,
          jwks_uri: `${this.issuer}/keys`,
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
          code_challenge_methods_supported: ['S256'],
        });
      case '/keys': {
        const key = this.#keys.publicKey.export({ format: 'jwk' });
        return void json(200, { keys: [{ ...key, kid: 'one', use: 'sig', alg: 'RS256' }] });
      }
      case '/choose':
        return this.#choose(url.searchParams, response);
      case '/token': {
        let body = '';
        for await (const text of request) body += String(text);
        const token = this.#token(new URLSearchParams(body));
        return void (token ? json(200, token) : json(400, { error: 'invalid_grant' }));
      }
      default:
        return void response.writeHead(404).end();
    }
  }

  /** The page where someone picks an account. A test without a browser says which in `as`. */
  #choose(asked: URLSearchParams, response: ServerResponse): void {
    const get = (name: string) => asked.get(name) ?? '';
    const right =
      get('client_id') === CLIENT_ID &&
      get('response_type') === 'code' &&
      get('code_challenge_method') === 'S256' &&
      get('scope') === 'openid email' &&
      get('prompt') === 'select_account';
    if (!right) return void response.writeHead(400).end('That is not how to ask');
    const back = new URL(get('redirect_uri'));
    back.searchParams.set('state', get('state'));
    const email = asked.get('as');
    if (email) {
      const code = randomBytes(16).toString('hex');
      this.#codes.set(code, {
        email,
        nonce: get('nonce'),
        challenge: get('code_challenge'),
        redirectUri: get('redirect_uri'),
      });
      back.searchParams.set('code', code);
      return void response.writeHead(302, { location: back.href }).end();
    }
    back.searchParams.set('error', 'access_denied');
    const accounts = [QUIZ_MASTER, SOMEONE_ELSE].map(
      (as) => `<p><a href="?${asked}&amp;as=${encodeURIComponent(as)}">${as}</a></p>`,
    );
    const page = `<title>Choose an account</title>${accounts.join('')}<a href="${back.href.replaceAll('&', '&amp;')}">Cancel</a>`;
    return void response.writeHead(200, { 'content-type': 'text/html' }).end(page);
  }

  #token(given: URLSearchParams): object | undefined {
    this.exchanges += 1;
    const asked = this.#codes.get(given.get('code') ?? '');
    // A code works once.
    this.#codes.delete(given.get('code') ?? '');
    const verifier = given.get('code_verifier') ?? '';
    const right =
      asked &&
      given.get('client_id') === CLIENT_ID &&
      given.get('client_secret') === CLIENT_SECRET &&
      given.get('redirect_uri') === asked.redirectUri &&
      createHash('sha256').update(verifier).digest('base64url') === asked.challenge;
    if (!right) return undefined;
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: this.issuer,
      aud: CLIENT_ID,
      sub: createHash('sha256').update(asked.email).digest('hex').slice(0, 20),
      email: asked.email,
      email_verified: true,
      nonce: asked.nonce,
      iat: now,
      exp: now + 3600,
      ...this.lies,
    };
    const body = `${encode({ alg: 'RS256', typ: 'JWT', kid: 'one' })}.${encode(claims)}`;
    const { privateKey } = this.forged ? this.#strangers : this.#keys;
    const signature = sign('sha256', Buffer.from(body), privateKey).toString('base64url');
    return {
      access_token: 'not used',
      token_type: 'Bearer',
      expires_in: 3600,
      id_token: `${body}.${signature}`,
    };
  }
}
