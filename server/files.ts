// Serves the built front end, from memory.
import { readdirSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, relative, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

interface File {
  type: string;
  body: Buffer;
  zipped: Buffer;
  cache: string;
}

/** `status`: what to send the app's page with, when it will only ask to sign in. */
export type Handler = (request: IncomingMessage, response: ServerResponse, status?: number) => void;

/** Without the query. Whatever a stranger sends, this never throws, and `new URL` does. */
export const pathOf = (request: IncomingMessage) => (request.url ?? '/').split('?')[0] ?? '/';

export function serveFiles(dir: string): Handler {
  const files = new Map<string, File>();
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const url = `/${relative(dir, path).split(sep).join('/')}`;
    const body = readFileSync(path);
    files.set(url, {
      type: TYPES[extname(path)] ?? 'application/octet-stream',
      body,
      zipped: gzipSync(body),
      // Vite puts a hash of the contents in these names, so they never change.
      cache: url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
  }
  const page = files.get('/index.html');
  if (!page) throw new Error(`${dir} has no index.html`);

  return (request, response, status = 200) => {
    const pathname = pathOf(request);
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405).end();
      return;
    }
    // Any address that isn't a file is one of the app's own pages.
    const file = files.get(pathname) ?? (extname(pathname) ? undefined : page);
    if (!file) {
      response.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      return;
    }
    const zip = /\bgzip\b/.test(String(request.headers['accept-encoding'] ?? ''));
    const body = zip ? file.zipped : file.body;
    response.writeHead(file === page ? status : 200, {
      'content-type': file.type,
      'content-length': body.length,
      'cache-control': file.cache,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      // Nobody else's page may put ours in a frame, and it isn't for search engines.
      'content-security-policy': "frame-ancestors 'none'",
      'x-robots-tag': 'noindex',
      vary: 'accept-encoding',
      ...(zip && { 'content-encoding': 'gzip' }),
    });
    response.end(request.method === 'HEAD' ? undefined : body);
  };
}
