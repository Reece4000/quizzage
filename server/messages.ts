// Turns what came in over a socket into a message we know, or nothing.
import { type ClientMessage, CODE, MAX_NAME, MAX_ROOM_NAME } from '../game/protocol.ts';
import { type Joker, JOKERS } from '../game/types.ts';

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

const isWhole = (value: unknown): value is number => Number.isSafeInteger(value);

export function parseMessage(data: string): ClientMessage | undefined {
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(data) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (typeof m !== 'object' || m === null) return undefined;
  switch (m.t) {
    case 'ping':
      return typeof m.c === 'number' ? { t: 'ping', c: m.c } : undefined;
    case 'answer':
      return isText(m.q, 10) && isWhole(m.choice) && isText(m.tap, 40)
        ? { t: 'answer', q: m.q, choice: m.choice, tap: m.tap }
        : undefined;
    case 'joker': {
      if (!isText(m.q, 10) || !JOKERS.includes(m.joker as Joker)) return undefined;
      const message = { t: 'joker', q: m.q, joker: m.joker as Joker } as const;
      if (m.target === undefined) return message;
      return isText(m.target, 10) ? { ...message, target: m.target } : undefined;
    }
    case 'next':
      return isWhole(m.step) ? { t: 'next', step: m.step } : undefined;
    case 'ready':
      return isWhole(m.step) ? { t: 'ready', step: m.step } : undefined;
    case 'shown':
      return isWhole(m.step) ? { t: 'shown', step: m.step } : undefined;
    case 'pause':
      return typeof m.on === 'boolean' ? { t: 'pause', on: m.on } : undefined;
    case 'remove':
      return isText(m.team, 10) ? { t: 'remove', team: m.team } : undefined;
    case 'create': {
      const name = typeof m.name === 'string' ? cleanName(m.name, MAX_ROOM_NAME) : '';
      // Not to be left out quietly: that would start a quiz about everything.
      if (m.set !== undefined && !isText(m.set, 40)) return undefined;
      return {
        t: 'create',
        ...(name && { name }),
        ...(m.set !== undefined && { set: m.set }),
        ...(m.picture === true && { picture: true }),
        ...(m.music === true && { music: true }),
      };
    }
    case 'join': {
      const name = typeof m.name === 'string' ? cleanName(m.name) : '';
      return name && isWhole(m.people) ? { t: 'join', name, people: m.people } : undefined;
    }
    case 'hello':
      return parseHello(m);
    default:
      return undefined;
  }
}

function parseHello(m: Record<string, unknown>): ClientMessage | undefined {
  const code = typeof m.code === 'string' && CODE.test(m.code) ? m.code : undefined;
  const key = isText(m.key, 200) ? m.key : undefined;
  if (m.role === 'host') {
    return key ? { t: 'hello', role: 'host', key, ...(code && { code }) } : undefined;
  }
  if (m.role === 'screen') {
    if (!key && !code) return undefined;
    return { t: 'hello', role: 'screen', ...(key && { key }), ...(code && { code }) };
  }
  if (!code) return undefined;
  if (m.role === 'team' && typeof m.token === 'string' && /^[\w-]{20,64}$/.test(m.token)) {
    return { t: 'hello', role: 'team', code, token: m.token };
  }
  return undefined;
}

const letters = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** A name that fits on the big screen and can't play tricks with it. Empty when nothing is left. */
export function cleanName(raw: string, most = MAX_NAME): string {
  const plain = raw
    .slice(0, 500)
    .normalize('NFC')
    // Control characters, and the ones that turn text around.
    .replaceAll(/[\p{Cc}\u2028\u2029]/gu, ' ')
    .replaceAll(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replaceAll(/\s+/g, ' ')
    .trim();
  if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(plain)) return '';
  // A letter with a pile of accents on it counts as one, so there is a limit on those too.
  return [...letters.segment(plain)]
    .slice(0, most)
    .map(({ segment }) => segment.slice(0, 16))
    .join('')
    .trim();
}
