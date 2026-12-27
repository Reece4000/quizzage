// The settings of the server itself, from the environment or a .env file. See .env.example.
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { type Settings, settingsWith } from '../game/settings.ts';

/** Signing in with Google, where it takes the place of the password. */
export interface GoogleSettings {
  clientId: string;
  clientSecret: string;
  /** The accounts that may run a quiz. Never empty. */
  emails: string[];
  /** Whose accounts they are. Only the tests have another. */
  issuer: string;
}

export interface Config {
  port: number;
  /** Where phones reach this server, when the address it finds for itself is the wrong one. */
  publicUrl: string | undefined;
  /** What the quiz master has to know. Undefined: make one up and remember it. */
  hostKey: string | undefined;
  /** Undefined: it's the password that counts. */
  google: GoogleSettings | undefined;
  questionsDir: string;
  dataDir: string;
  /** Where to keep a copy of the logs, on a server whose own disk doesn't outlive it. */
  copiesDir: string | undefined;
  /**
   * How many servers of the host's own stand between this one and the internet. Each adds the address
   * it was called from to x-forwarded-for, and anything before those could be made up.
   */
  proxies: number;
  /** The built front end. */
  pagesDir: string;
  settings: Settings;
  dev: boolean;
}

/** All of it or none of it: half set up would let in the wrong people, or nobody. */
function readGoogle(env: NodeJS.ProcessEnv, publicUrl?: string): GoogleSettings | undefined {
  const names = ['CLIENT_ID', 'CLIENT_SECRET', 'EMAILS'].map((name) => `QUIZZAGE_GOOGLE_${name}`);
  const [clientId = '', clientSecret = '', listed = ''] = names.map((name) => env[name]?.trim());
  if (!clientId && !clientSecret && !listed) return undefined;
  const missing = names.filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(`Google sign-in is only half set up. Still to set: ${missing.join(', ')}`);
  }
  const emails = listed.split(/[\s,]+/).filter(Boolean);
  if (emails.length === 0) throw new Error('QUIZZAGE_GOOGLE_EMAILS has nobody on it');
  const wrong = emails.find((email) => !/^[^@]+@[^@]+$/.test(email));
  if (wrong) throw new Error(`QUIZZAGE_GOOGLE_EMAILS has "${wrong}", which isn’t an email address`);
  // Google sends people back to this address. It has to be https, except on this computer.
  const address = publicUrl ? new URL(publicUrl) : undefined;
  const safe = address?.protocol === 'https:' || address?.hostname === 'localhost';
  if (!safe || address?.origin !== publicUrl) {
    throw new Error(
      'Google sign-in needs QUIZZAGE_URL to be the address of this server, such as https://quiz.example',
    );
  }
  const issuer = env.QUIZZAGE_GOOGLE_ISSUER || 'https://accounts.google.com';
  return { clientId, clientSecret, emails, issuer };
}

export function readConfig(env: NodeJS.ProcessEnv): Config {
  const port = Number(env.PORT || 2512);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`PORT is ${env.PORT}`);
  const proxies = Number(env.QUIZZAGE_PROXIES || 0);
  if (!Number.isInteger(proxies) || proxies < 0) {
    throw new Error(`QUIZZAGE_PROXIES is ${env.QUIZZAGE_PROXIES}`);
  }
  const publicUrl = env.QUIZZAGE_URL
    ? new URL(env.QUIZZAGE_URL).href.replace(/\/+$/, '')
    : undefined;
  return {
    port,
    publicUrl,
    hostKey: env.QUIZZAGE_HOST_KEY || undefined,
    google: readGoogle(env, publicUrl),
    questionsDir: resolve(env.QUIZZAGE_QUESTIONS || 'questions'),
    dataDir: resolve(env.QUIZZAGE_DATA || 'data'),
    copiesDir: env.QUIZZAGE_COPIES ? resolve(env.QUIZZAGE_COPIES) : undefined,
    proxies,
    pagesDir: resolve(import.meta.dirname, '../dist'),
    settings: settingsWith(JSON.parse(env.QUIZZAGE_SETTINGS || '{}')),
    dev: env.QUIZZAGE_DEV === '1',
  };
}

/** Home and office networks first; the addresses virtual machines and the like use, last. */
function likelihood(name: string, address: string): number {
  if (/^(bridge|docker|veth|vmnet|vboxnet|utun|tun|tap|awdl|llw)/.test(name)) return 0;
  if (address.startsWith('192.168.')) return 4;
  if (address.startsWith('10.')) return 3;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 2;
  return 1;
}

/** This computer's addresses on its networks, the one phones are most likely to reach first. */
export function networkAddresses(interfaces = networkInterfaces()): string[] {
  return Object.entries(interfaces)
    .flatMap(([name, addresses]) =>
      (addresses ?? [])
        .filter(({ family, internal, address }) => {
          return family === 'IPv4' && !internal && !address.startsWith('169.254.');
        })
        .map(({ address }) => ({ address, rank: likelihood(name, address) })),
    )
    .toSorted((a, b) => b.rank - a.rank)
    .map(({ address }) => address);
}
