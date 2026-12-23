// Gets the picture or the clip of a question to the display, whole, before anyone sees or hears it.
import { useEffect, useState } from 'react';
import type { ShownMedia } from '../../game/views.ts';
import { readClip } from './sound/index.ts';

export interface Loaded {
  src: string;
  /** A picture, at an address inside this page. */
  picture?: string;
  clip?: AudioBuffer;
  /** It can't be had. The question is asked without it. */
  failed?: true;
}

const TRY_AGAIN_MS = [300, 700, 1500, 3000];

const wait = (ms: number) => new Promise<void>((done) => void setTimeout(done, ms));

/** The file itself. null when the server says there is none, which it won't take back. */
async function fetchFile(src: string, signal: AbortSignal): Promise<Blob | null> {
  for (const again of [...TRY_AGAIN_MS, null]) {
    try {
      const response = await fetch(src, { signal });
      if (response.ok) return await response.blob();
      if (response.status === 404) return null;
    } catch {
      // The connection went. The game may well still be there in a moment.
    }
    if (again === null || signal.aborted) break;
    await wait(again);
  }
  return null;
}

async function load({ kind, src }: ShownMedia, signal: AbortSignal): Promise<Loaded> {
  const file = await fetchFile(src, signal);
  if (!file) return { src, failed: true };
  if (kind === 'music') return { src, clip: await readClip(await file.arrayBuffer()) };
  const picture = URL.createObjectURL(file);
  signal.addEventListener('abort', () => URL.revokeObjectURL(picture));
  const image = new Image();
  image.src = picture;
  await image.decode();
  return { src, picture };
}

/** What there is of it so far: null while it's loading. */
export function useMedia(media: ShownMedia | null): Loaded | null {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const { kind, src } = media ?? {};
  useEffect(() => {
    if (!kind || !src) return undefined;
    const leaving = new AbortController();
    const { signal } = leaving;
    const get = async () => {
      // A file can turn out not to be a picture or a clip after all.
      const result = await load({ kind, src }, signal).catch((): Loaded => ({ src, failed: true }));
      if (!signal.aborted) setLoaded(result);
    };
    void get();
    return () => leaving.abort();
  }, [kind, src]);
  return loaded !== null && loaded.src === src ? loaded : null;
}
