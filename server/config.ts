// The settings of the server itself, from the environment or a .env file. See .env.example.
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { type Settings, settingsWith } from '../game/settings.ts';
import type { Bucket } from './keep.ts';

export interface Config {
  port: number;
  /** Where phones reach this server, when the address it finds for itself is the wrong one. */
  publicUrl: string | undefined;
  /** What the quiz master has to know. Undefined: make one up and remember it. */
  hostKey: string | undefined;
  questionsDir: string;
  dataDir: string;
  /** Where to keep a copy of the logs, on a server whose own disk doesn't outlive it. */
  bucket: Bucket | undefined;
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

export function readConfig(env: NodeJS.ProcessEnv): Config {
  const port = Number(env.PORT || 2512);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`PORT is ${env.PORT}`);
  const proxies = Number(env.QUIZZAGE_PROXIES || 0);
  if (!Number.isInteger(proxies) || proxies < 0) {
    throw new Error(`QUIZZAGE_PROXIES is ${env.QUIZZAGE_PROXIES}`);
  }
  return {
    port,
    publicUrl: env.QUIZZAGE_URL ? new URL(env.QUIZZAGE_URL).href.replace(/\/+$/, '') : undefined,
    hostKey: env.QUIZZAGE_HOST_KEY || undefined,
    questionsDir: resolve(env.QUIZZAGE_QUESTIONS || 'questions'),
    dataDir: resolve(env.QUIZZAGE_DATA || 'data'),
    bucket: env.QUIZZAGE_BUCKET ? { name: env.QUIZZAGE_BUCKET } : undefined,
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
