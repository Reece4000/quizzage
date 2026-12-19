// A Wi-Fi of its own for one phone, between it and the server, that can go dead. A real one does
// that without a word: nothing arrives any more, and neither side is told.
import { once } from 'node:events';
import { type AddressInfo, connect, createServer, type Socket } from 'node:net';

export interface Wifi {
  url: string;
  drop: () => void;
  back: () => void;
  finish: () => Promise<void>;
}

export async function wifi(server: string): Promise<Wifi> {
  const { port } = new URL(server);
  const sockets = new Set<Socket>();
  let dead = false;
  const proxy = createServer((phone) => {
    const line = connect(Number(port), 'localhost');
    for (const [from, to] of [
      [phone, line],
      [line, phone],
    ] as const) {
      sockets.add(from);
      from.on('data', (data) => {
        if (!dead) to.write(data);
      });
      from.on('close', () => {
        sockets.delete(from);
        if (!dead) to.destroy();
      });
      from.on('error', () => from.destroy());
    }
  }).listen(0);
  await once(proxy, 'listening');
  return {
    url: `http://localhost:${(proxy.address() as AddressInfo).port}`,
    drop: () => {
      dead = true;
    },
    back: () => {
      // What was sent into the void is gone, so the old lines are no use to anyone.
      for (const socket of sockets) socket.destroy();
      dead = false;
    },
    finish: async () => {
      for (const socket of sockets) socket.destroy();
      proxy.close();
      await once(proxy, 'close');
    },
  };
}
