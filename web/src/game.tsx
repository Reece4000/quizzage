// Ties the connection to React.
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useReducer,
  useState,
  useSyncExternalStore,
} from 'react';
import { Connection, type Snapshot } from './connection.ts';
import type { ClientMessage } from '../../game/protocol.ts';

const Line = createContext<Connection | null>(null);

/** Opens a line to the server for as long as this is on the page. */
export function Connected({
  hello,
  sleeps = false,
  children,
}: {
  hello: () => ClientMessage;
  sleeps?: boolean;
  children: ReactNode;
}) {
  const [connection] = useState(() => new Connection(hello, sleeps));
  useEffect(() => connection.start(), [connection]);
  return <Line value={connection}>{children}</Line>;
}

export function useConnection(): Connection {
  const connection = useContext(Line);
  if (!connection) throw new Error('There is no connection here');
  return connection;
}

export function useGame(): Snapshot {
  const connection = useConnection();
  return useSyncExternalStore(connection.subscribe, connection.snapshot);
}

/**
 * Milliseconds until a moment on the server's clock, and 0 after it. While the game is paused, the
 * clock stands still at `stoppedAt`.
 */
export function useTimeLeft(until: number, stoppedAt: number | null = null): number {
  const connection = useConnection();
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const timer = setInterval(() => {
      tick();
      // Not right at the end, in case our idea of the server's time is still settling.
      if (connection.now() > until + 1000) clearInterval(timer);
    }, 100);
    return () => clearInterval(timer);
  }, [connection, until]);
  return Math.max(0, until - (stoppedAt ?? connection.now()));
}

/** Keeps the screen from going to sleep, in browsers and on addresses that allow it. */
export function useAwake(): void {
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let left = false;
    const ask = async () => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      try {
        lock = await navigator.wakeLock.request('screen');
        if (left) await lock.release();
      } catch {
        // Not allowed, or the battery is low. The game doesn't need it.
      }
    };
    void ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      left = true;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release();
    };
  }, []);
}
