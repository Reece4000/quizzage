// Signing in with Google, against a pretend one: who gets in, who doesn't, and what a cookie is worth.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { request as ask } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, beforeEach, test, type TestContext } from 'node:test';
import type { ClientMessage, SignInStatus, View } from '../../game/protocol.ts';
import type { HostView, ScreenView } from '../../game/views.ts';
import { type Config, readConfig } from '../../server/config.ts';
import { SignedCookie } from '../../server/cookies.ts';
import { startServer } from '../../server/server.ts';
import { mailbox } from '../../server/sign-in.ts';
import { TestClient } from '../client.ts';
import { FakeGoogle, QUIZ_MASTER, SOMEONE_ELSE } from '../google.ts';

const ADDRESS = 'https://quiz.example';
const KEY = 'a password from before';
const fixtures = resolve(import.meta.dirname, '../fixtures');
const scratch = mkdtempSync(join(tmpdir(), 'quizzage-sign-in-'));

let google: FakeGoogle;
before(async () => {
  google = await FakeGoogle.start();
});
beforeEach((t) => {
  google.lies = {};
  google.forged = false;
  google.down = false;
  // It says why nobody was signed in.
  (t as TestContext).mock.method(console, 'error', () => {});
});
after(async () => {
  await google.close();
  rmSync(scratch, { recursive: true, force: true });
});

let folders = 0;
const WITHOUT_GOOGLE = {
  QUIZZAGE_GOOGLE_CLIENT_ID: '',
  QUIZZAGE_GOOGLE_CLIENT_SECRET: '',
  QUIZZAGE_GOOGLE_EMAILS: '',
};
/** Settings as a host would write them, with a disk of its own. */
const config = (more: Record<string, string> = {}): Config => ({
  ...readConfig({
    QUIZZAGE_URL: ADDRESS,
    QUIZZAGE_HOST_KEY: KEY,
    QUIZZAGE_QUESTIONS: join(fixtures, 'questions'),
    QUIZZAGE_DATA: join(scratch, `${(folders += 1)}`),
    ...google.env(),
    ...more,
  }),
  port: 0,
  pagesDir: join(fixtures, 'pages'),
});

async function running(t: TestContext, using = config()) {
  const server = await startServer(using);
  let open = true;
  const close = async () => {
    if (open) await server.close();
    open = false;
  };
  t.after(close);
  return { url: `http://localhost:${server.port}`, close, hostKey: server.hostKey };
}

/** As much of a browser as signing in needs. It goes to the server for the address it's known by. */
class Browser {
  readonly url: string;
  readonly cookies = new Map<string, string>();
  /** What came with each cookie, such as HttpOnly. */
  readonly rules = new Map<string, string>();

  constructor(url: string) {
    this.url = url;
  }

  get cookie(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await fetch(this.url + path, {
      redirect: 'manual',
      ...init,
      headers: { cookie: this.cookie, ...init.headers },
    });
    for (const set of response.headers.getSetCookie()) {
      const [, name = '', value = '', rules = ''] = /^([^=]+)=([^;]*); (.*)$/.exec(set) ?? [];
      this.rules.set(name, rules);
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    return response;
  }

  /** Goes to Google and chooses an account. Returns the way back, without taking it. */
  async choose(email: string, next = '/screen'): Promise<string> {
    const away = await this.fetch(`/auth/login?next=${encodeURIComponent(next)}`);
    assert.equal(away.status, 302);
    const choice = `${away.headers.get('location')}&as=${encodeURIComponent(email)}`;
    const back = (await fetch(choice, { redirect: 'manual' })).headers.get('location') ?? '';
    assert.ok(back.startsWith(`${ADDRESS}/auth/callback?`), back);
    return back.slice(ADDRESS.length);
  }

  /** All the way, to the page it ends on. */
  async signIn(email: string, next?: string): Promise<string | null> {
    const back = await this.fetch(await this.choose(email, next));
    assert.equal(back.status, 302);
    return back.headers.get('location');
  }

  async status(): Promise<SignInStatus> {
    return (await (await this.fetch('/auth/status')).json()) as SignInStatus;
  }

  /** Opens the WebSocket, as one of our own pages does. */
  open<V extends View = ScreenView>(hello: ClientMessage, origin: string | null = ADDRESS) {
    return TestClient.open<V>(this.url, hello, {
      cookie: this.cookie,
      ...(origin !== null && { origin }),
    });
  }

  /** What the server says to someone who wants to run a quiz: "home", or why not. */
  async runs(origin?: string | null): Promise<string> {
    const client = await this.open({ t: 'hello', role: 'screen' }, origin);
    const reply = await client.next(() => true);
    return reply.t === 'refused' ? reply.why : reply.t;
  }
}

const SESSION = '__Host-quizzage-session';
const ATTEMPT = '__Host-quizzage-attempt';
const inAnHour = () => Date.now() + 3_600_000;
const cookieFor = (purpose: string, value: object, until: number, secret = google.clientSecret) =>
  new SignedCookie(purpose, secret, true).write(value, until).split(/[=;]/)[1] ?? '';

test('an account on the list signs in, and creates and runs a game', async (t) => {
  const { url, hostKey } = await running(t);
  assert.equal(hostKey, undefined);
  const browser = new Browser(url);
  const signIn = `${ADDRESS}/auth/login`;
  assert.deepEqual(await browser.status(), { google: signIn, signedIn: false, problem: null });
  assert.equal(await browser.runs(), 'sign-in');

  assert.equal(await browser.signIn(QUIZ_MASTER), '/screen');
  assert.deepEqual(await browser.status(), { google: signIn, signedIn: true, problem: null });
  assert.deepEqual([...browser.cookies.keys()], [SESSION]);
  const rules = (browser.rules.get(SESSION) ?? '').split('; ');
  for (const rule of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/']) assert.ok(rules.includes(rule));

  const display = await browser.open({ t: 'hello', role: 'screen' });
  await display.next((m) => m.t === 'home');
  display.send({ t: 'create' });
  const { code, runs, step } = await display.until(() => true);
  assert.equal(runs, true);
  // A phone has the code and nothing else, and may be on a page of anyone's.
  const phone = await TestClient.team(url, code, 'Tinsel');
  display.send({ t: 'next', step });
  await phone.stage('intro');
  const remote = await browser.open<HostView>({ t: 'hello', role: 'host', code });
  assert.equal((await remote.until(() => true)).role, 'host');
});

test('a game goes on after the server and its disk are replaced', async (t) => {
  const copies = { QUIZZAGE_COPIES: mkdtempSync(join(scratch, 'copies-')) };
  const first = await running(t, config(copies));
  const browser = new Browser(first.url);
  await browser.signIn(QUIZ_MASTER);
  const display = await browser.open({ t: 'hello', role: 'screen' });
  await display.next((m) => m.t === 'home');
  display.send({ t: 'create' });
  const { code } = await display.until(() => true);
  await first.close();

  const second = await running(t, config(copies));
  const later = new Browser(second.url);
  for (const [name, value] of browser.cookies) later.cookies.set(name, value);
  assert.equal((await later.status()).signedIn, true);
  const again = await later.open({ t: 'hello', role: 'screen', code });
  assert.equal((await again.until(() => true)).runs, true);
});

test('an account that isn’t on the list is told so once, and can choose another', async (t) => {
  const { url } = await running(t);
  const browser = new Browser(url);
  assert.equal(await browser.signIn(SOMEONE_ELSE, '/host/BCDF'), '/host/BCDF');
  assert.ok(!browser.cookies.has(SESSION));
  assert.equal(await browser.runs(), 'sign-in');
  const { signedIn, problem } = await browser.status();
  assert.deepEqual([signedIn, problem], [false, { why: 'not-allowed', email: SOMEONE_ELSE }]);
  assert.equal((await browser.status()).problem, null);

  await browser.signIn(QUIZ_MASTER);
  assert.equal(await browser.runs(), 'home');
});

test('an address that Google hasn’t verified doesn’t get in', async (t) => {
  const { url } = await running(t);
  const browser = new Browser(url);
  for (const lie of [{ email_verified: false }, { email_verified: undefined }]) {
    google.lies = lie;
    await browser.signIn(QUIZ_MASTER);
    const { signedIn, problem } = await browser.status();
    assert.deepEqual([signedIn, problem?.why], [false, 'unverified']);
  }
  google.lies = { email: undefined };
  await browser.signIn(QUIZ_MASTER);
  assert.equal((await browser.status()).problem?.why, 'failed');
});

test('an ID token that isn’t right in every way is refused', async (t) => {
  const { url } = await running(t);
  const browser = new Browser(url);
  const past = Math.floor(Date.now() / 1000) - 7200;
  const refused = async (what: string) => {
    await browser.signIn(QUIZ_MASTER);
    assert.ok(!browser.cookies.has(SESSION), what);
    assert.deepEqual((await browser.status()).problem, { why: 'failed' }, what);
  };
  for (const [what, lies] of Object.entries({
    'for another app': { aud: 'another-client' },
    'from someone else': { iss: 'https://accounts.example' },
    'of another sign-in': { nonce: 'another-nonce' },
    'without a nonce': { nonce: undefined },
    'too old': { iat: past, exp: past + 3600 },
  })) {
    google.lies = lies;
    await refused(what);
  }
  google.lies = {};
  google.forged = true;
  await refused('signed with another key');
  google.forged = false;
  await browser.signIn(QUIZ_MASTER);
  assert.equal(await browser.runs(), 'home', 'and a right one still works');
});

test('a way back that didn’t start in this browser leads nowhere', async (t) => {
  const { url } = await running(t);
  const browser = new Browser(url);
  const exchanges = google.exchanges;
  const back = await browser.choose(QUIZ_MASTER);
  // Someone sends the quiz master a link, to have them signed in as somebody else.
  const victim = new Browser(url);
  const bad = back.replace(/state=[^&]+/, 'state=made-up');
  for (const [who, path] of [
    [victim, back],
    [browser, bad],
    [browser, back], // The attempt was over after the bad one.
    [victim, '/auth/callback'],
  ] as const) {
    const response = await who.fetch(path);
    assert.equal(response.headers.get('location'), '/screen');
    assert.deepEqual((await who.status()).problem, { why: 'expired' });
    assert.equal(await who.runs(), 'sign-in');
  }
  assert.equal(google.exchanges, exchanges, 'and Google is never asked');

  // The same way back twice.
  const good = await browser.choose(QUIZ_MASTER);
  const attempt = browser.cookies.get(ATTEMPT) ?? '';
  await browser.fetch(good);
  assert.equal(await browser.runs(), 'home');
  const replay = new Browser(url);
  replay.cookies.set(ATTEMPT, attempt);
  await replay.fetch(good);
  assert.equal(await replay.runs(), 'sign-in');

  const slow = new Browser(url);
  const late = await slow.choose(QUIZ_MASTER);
  const state = new URLSearchParams(late.split('?')[1]).get('state');
  const over = { state, nonce: 'n', verifier: 'v', next: '/screen' };
  slow.cookies.set(ATTEMPT, cookieFor('attempt', over, Date.now() - 1));
  await slow.fetch(late);
  assert.deepEqual((await slow.status()).problem, { why: 'expired' });
});

test('changing your mind at Google is no mistake', async (t) => {
  const { url } = await running(t);
  const browser = new Browser(url);
  const back = new URL(ADDRESS + (await browser.choose(QUIZ_MASTER, '/sounds')));
  back.searchParams.delete('code');
  back.searchParams.set('error', 'access_denied');
  const response = await browser.fetch(back.pathname + back.search);
  assert.equal(response.headers.get('location'), '/sounds');
  assert.deepEqual((await browser.status()).problem, { why: 'cancelled' });
});

test('a session that is forged, changed, over, or for something else is worth nothing', async (t) => {
  const { url } = await running(t);
  const browser = new Browser(url);
  await browser.signIn(QUIZ_MASTER);
  const real = browser.cookies.get(SESSION) ?? '';
  const [body = '', signature = ''] = real.split('.');
  const me = { email: QUIZ_MASTER, since: Date.now() };
  const other = Buffer.from(JSON.stringify({ value: me, until: inAnHour() })).toString('base64url');
  for (const [what, value] of Object.entries({
    'signed with another secret': cookieFor('session', me, inAnHour(), 'a guess'),
    'without a signature': body,
    'with an empty signature': `${body}.`,
    'with more behind it': `${real}.x`,
    'with other contents': `${other}.${signature}`,
    'an hour too old': cookieFor('session', me, Date.now() - 3_600_000),
    'signed for another purpose': cookieFor('attempt', me, inAnHour()),
    'of an address not on the list': cookieFor(
      'session',
      { ...me, email: SOMEONE_ELSE },
      inAnHour(),
    ),
    nonsense: '%%%',
  })) {
    browser.cookies.set(SESSION, value);
    assert.equal(await browser.runs(), 'sign-in', what);
    assert.equal((await browser.status()).signedIn, false, what);
    assert.equal((await browser.fetch('/sounds')).status, 401, what);
  }
  browser.cookies.set(SESSION, cookieFor('session', me, inAnHour()));
  assert.equal(await browser.runs(), 'home');
});

test('someone taken off the list is out, whatever cookie they have', async (t) => {
  const first = await running(t, config(google.env(`${QUIZ_MASTER}, ${SOMEONE_ELSE}`)));
  const browser = new Browser(first.url);
  await browser.signIn(SOMEONE_ELSE);
  assert.equal(await browser.runs(), 'home');
  const second = new Browser((await running(t)).url);
  second.cookies.set(SESSION, browser.cookies.get(SESSION) ?? '');
  assert.equal(await second.runs(), 'sign-in');
});

test('a session lasts for as long as it’s used, up to half a year', async (t) => {
  const { url } = await running(t);
  const browser = new Browser(url);
  const days = 86_400_000;
  const left = () => Number(/Max-Age=(\d+)/.exec(browser.rules.get(SESSION) ?? '')?.[1]) / 86_400;
  const used = async (since: number) => {
    const value = { email: QUIZ_MASTER, since };
    browser.cookies.set(SESSION, cookieFor('session', value, inAnHour()));
    assert.equal((await browser.status()).signedIn, true);
    return Math.round(left());
  };
  assert.equal(await used(Date.now() - 100 * days), 30);
  assert.equal(await used(Date.now() - 170 * days), 10);
});

test('another site’s page can’t use the cookie, and phones don’t need one', async (t) => {
  const { url } = await running(t);
  const browser = new Browser(url);
  await browser.signIn(QUIZ_MASTER);
  for (const origin of ['https://evil.example', `${ADDRESS}.evil.example`, 'http://quiz.example', null]) {
    assert.equal(await browser.runs(origin), 'sign-in', `${origin}`);
  }
  const host = await browser.open<HostView>({ t: 'hello', role: 'host' });
  await host.next((m) => m.t === 'home');
  host.send({ t: 'create' });
  const { code } = await host.until(() => true);
  // From there a display can only watch, and a team can play.
  const display = await browser.open({ t: 'hello', role: 'screen', code }, 'https://evil.example');
  assert.equal((await display.until(() => true)).runs, false);
  const token = 'one-secret-of-one-phone-';
  const phone = await browser.open({ t: 'hello', role: 'team', code, token }, null);
  await phone.next((m) => m.t === 'who');

  // Nor can it sign anyone out.
  const signOut = (origin: string) =>
    browser.fetch('/auth/logout', { method: 'POST', headers: { origin } });
  assert.equal((await signOut('https://evil.example')).status, 403);
  assert.equal(await browser.runs(), 'home');
  assert.equal((await browser.fetch('/auth/logout')).status, 200, 'only a page, like any address');
  assert.equal(await browser.runs(), 'home');
  assert.equal((await signOut(ADDRESS)).status, 204);
  assert.ok(!browser.cookies.has(SESSION));
  assert.equal(await browser.runs(), 'sign-in');
});

test('with Google sign-in there is no password any more', async (t) => {
  const { url } = await running(t);
  for (const role of ['host', 'screen'] as const) {
    const client = await TestClient.open(url, { t: 'hello', role, key: KEY });
    assert.deepEqual(await client.next(() => true), { t: 'refused', why: 'sign-in' });
  }
});

test('the server keeps the quiz master’s pages to itself, and no others', async (t) => {
  const { url } = await running(t);
  const browser = new Browser(url);
  const status = async (path: string) => (await browser.fetch(path)).status;
  const locked = ['/host', '/host/BCDF', '/screen', '/screen/nothing', '/sounds', '/sounds?x=/'];
  for (const path of locked) assert.equal(await status(path), 401, path);
  for (const path of ['/', '/BCDF', '/watch', '/screen/BCDF', '/screen/bcdf', '/status']) {
    assert.equal(await status(path), 200, path);
  }
  await browser.signIn(QUIZ_MASTER);
  for (const path of locked) assert.equal(await status(path), 200, path);
});

test('signing in never leads to another site', async (t) => {
  const { url } = await running(t);
  for (const next of ['https://evil.example', '//evil.example', '/\\evil.example', '/BCDF', '/auth/login']) {
    assert.equal(await new Browser(url).signIn(QUIZ_MASTER, next), '/screen', next);
  }
  assert.equal(await new Browser(url).signIn(QUIZ_MASTER, '/host/BCDF'), '/host/BCDF');
});

test('trying over and over is cut short, for that address only', async (t) => {
  const { url } = await running(t, config({ QUIZZAGE_PROXIES: '1' }));
  const from = async (address: string) => {
    const browser = new Browser(url);
    await browser.fetch('/auth/login', { headers: { 'x-forwarded-for': address } });
    return (await browser.status()).problem?.why;
  };
  for (let i = 0; i < 20; i++) assert.equal(await from('203.0.113.7'), undefined);
  assert.equal(await from('203.0.113.7'), 'too-many-tries');
  assert.equal(await from('203.0.113.8'), undefined);
});

test('when Google can’t be reached, the page says so, and the next try works', async (t) => {
  const { url } = await running(t);
  const browser = new Browser(url);
  google.down = true;
  const response = await browser.fetch('/auth/login?next=/host');
  assert.equal(response.headers.get('location'), '/host');
  assert.deepEqual((await browser.status()).problem, { why: 'failed' });
  google.down = false;
  assert.equal(await browser.signIn(QUIZ_MASTER, '/host'), '/host');
  assert.equal(await browser.runs(), 'home');
});

test('without Google it is the password, as before', async (t) => {
  const { url, hostKey } = await running(t, config(WITHOUT_GOOGLE));
  assert.equal(hostKey, KEY);
  const browser = new Browser(url);
  assert.deepEqual(await browser.status(), { google: null, signedIn: false, problem: null });
  for (const path of ['/host', '/screen', '/sounds']) {
    assert.equal((await browser.fetch(path)).status, 200, path);
  }
  const host = await TestClient.host(url, KEY);
  assert.equal(host.view?.stage.name, 'lobby');
  // A cookie from when it was Google doesn't get anyone in.
  const me = { email: QUIZ_MASTER, since: Date.now() };
  browser.cookies.set(SESSION, cookieFor('session', me, inAnHour()));
  assert.equal(await browser.runs(), 'sign-in');

  const without = config({ ...WITHOUT_GOOGLE, QUIZZAGE_HOST_KEY: '' });
  const { url: other, hostKey: madeUp = '' } = await running(t, without);
  assert.match(madeUp, /^[A-Z]{12}$/);
  assert.equal((await TestClient.host(other, madeUp)).view?.stage.name, 'lobby');
});

test('Google sign-in is set up whole, or the server doesn’t start', () => {
  const whole = { QUIZZAGE_URL: `${ADDRESS}/`, ...google.env(' One@Example.com,two@example.com\n') };
  const { google: read } = readConfig(whole);
  assert.deepEqual(read?.emails, ['One@Example.com', 'two@example.com']);
  assert.equal(readConfig({ QUIZZAGE_URL: ADDRESS }).google, undefined);
  const real = readConfig({ ...whole, QUIZZAGE_GOOGLE_ISSUER: undefined });
  assert.equal(real.google?.issuer, 'https://accounts.google.com');
  for (const [change, says] of [
    [{ QUIZZAGE_GOOGLE_EMAILS: '' }, /QUIZZAGE_GOOGLE_EMAILS/],
    [{ QUIZZAGE_GOOGLE_EMAILS: undefined }, /QUIZZAGE_GOOGLE_EMAILS/],
    [{ QUIZZAGE_GOOGLE_EMAILS: ' , ,' }, /has nobody on it/],
    [{ QUIZZAGE_GOOGLE_EMAILS: '*' }, /isn’t an email address/],
    [{ QUIZZAGE_GOOGLE_CLIENT_SECRET: '' }, /QUIZZAGE_GOOGLE_CLIENT_SECRET/],
    [{ QUIZZAGE_GOOGLE_CLIENT_ID: '' }, /QUIZZAGE_GOOGLE_CLIENT_ID/],
    [{ QUIZZAGE_URL: '' }, /QUIZZAGE_URL/],
    [{ QUIZZAGE_URL: 'http://quiz.example' }, /QUIZZAGE_URL/],
    [{ QUIZZAGE_URL: 'https://example.com/quiz' }, /QUIZZAGE_URL/],
  ] as const) {
    assert.throws(() => readConfig({ ...whole, ...change }), says, JSON.stringify(change));
  }
  assert.ok(readConfig({ ...whole, QUIZZAGE_URL: 'http://localhost:2512' }).google);
});

test('two ways to write one mailbox are the same address', () => {
  assert.equal(mailbox(' A.b+tv@GoogleMail.com'), 'ab@gmail.com');
  assert.equal(mailbox('Quiz.Master+tv@example.com'), 'quiz.master+tv@example.com');
});

test('an address that makes no sense doesn’t stop the server', async (t) => {
  for (const using of [config(), config(WITHOUT_GOOGLE)]) {
    const { url } = await running(t, using);
    const { port } = new URL(url);
    for (const path of ['//', '//[', '/auth/login?next=%', '/auth/callback?%=%&state=%00']) {
      // Not with fetch, which would tidy it up first.
      const status = await new Promise((done, fail) => {
        const call = ask({ port, path }, (response) => {
          response.resume();
          done(response.statusCode);
        });
        call.on('error', fail).end();
      });
      assert.ok([200, 302, 404].includes(Number(status)), `${path}: ${status}`);
    }
    assert.equal((await fetch(`${url}/status`)).status, 200);
  }
});
