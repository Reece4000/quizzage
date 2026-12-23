// Gives the shared display the picture or the clip of the question that is open, and nobody anything
// else. The files are in the questions folder, so they go wherever the questions go. They are read
// when they're asked for: there are too many to keep in memory, and a game needs a dozen.
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import { MEDIA_FILE } from '../game/pick.ts';
import { openMedia } from '../game/views.ts';
import type { Rooms } from './rooms.ts';

const TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
};

const ADDRESS = /^\/media\/([A-Z]{4})\/([0-9a-f]{32})$/;

export const isMedia = (url: string | undefined) => url?.startsWith('/media/') ?? false;

/** The folder with the pictures and the clips, inside the one with the questions. */
export const mediaDir = (questionsDir: string) => join(questionsDir, 'media');

export async function serveMedia(
  request: IncomingMessage,
  response: ServerResponse,
  rooms: Rooms,
  questionsDir: string,
): Promise<void> {
  const missing = () => {
    response.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
    response.end('Not found');
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405).end();
    return;
  }
  const [, code = '', key = ''] = ADDRESS.exec(request.url ?? '') ?? [];
  try {
    const game = (await rooms.find(code))?.game;
    const media = game && openMedia(game, key);
    // The name comes from a log, and a log is only a file.
    if (!media || !MEDIA_FILE[media.kind].test(media.file)) return missing();
    const body = await readFile(join(mediaDir(questionsDir), media.file));
    response.writeHead(200, {
      'content-type': TYPES[extname(media.file)] ?? 'application/octet-stream',
      'content-length': body.length,
      // Its address is used once, in one game, so the display may keep it.
      'cache-control': 'private, max-age=3600, immutable',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex',
    });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch (error) {
    // Such as a file taken out while its game was going on. The display asks the question without it.
    console.error('Can’t give the display its picture or clip:', error);
    missing();
  }
}
