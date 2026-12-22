// Makes our own clips for the music round: old tunes, played by the game's band into files. It makes
// no sound while it works.
//
//   node scripts/make-clips.mjs <ffmpeg>              makes every clip in questions/media/ again
//   node scripts/make-clips.mjs <ffmpeg> silent-night  only that one
//
// It needs ffmpeg to turn the sound into mp3, and the browser that the tests use.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { build } from 'vite';
import { CLIPS } from './clips.mjs';

const RATE = 44_100;
const ROOT = join(import.meta.dirname, '..');

/** Runs in the browser: plays one clip into a buffer, and gives it back as 16-bit samples. */
async function render({ tune, bpm, beats, melody, chords, seconds }) {
  const { TUNES, bell, deskFor, lighten, pluck, sleigh } = globalThis.band;
  const ctx = new OfflineAudioContext(2, seconds * 44_100, 44_100);
  const desk = deskFor(ctx, lighten(ctx, ctx.destination));
  const start = 0.05;
  if (tune) {
    // The game's own music. Music has no echo there, and has a little here.
    const { bpm: pace, beats: long, notes } = TUNES[tune];
    for (let round = 0; (round * long * 60) / pace < seconds; round++) {
      for (const { beat, play } of notes) {
        const at = start + ((round * long + beat) * 60) / pace;
        if (at < seconds) play(desk, at);
      }
    }
  } else {
    const beat = 60 / bpm;
    for (const [at, note, long] of melody) {
      bell(desk, start + at * beat, note, 0.2, 0.6 + long * beat * 0.9);
      pluck(desk, start + at * beat, note, 0.09, 0.2 + long * beat * 0.8);
    }
    for (const [at, notes, long] of chords) {
      for (const [i, note] of notes.entries()) {
        pluck(desk, start + at * beat + i * 0.012, note, 0.07, 0.3 + long * beat * 0.7);
      }
    }
    for (let at = 0; at < beats; at += 1) sleigh(desk, start + at * beat, 0.008);
  }
  const sound = await ctx.startRendering();
  const sides = [sound.getChannelData(0), sound.getChannelData(1)];
  let text = '';
  for (let i = 0; i < sound.length; i++) {
    for (const side of sides) {
      const value = Math.round(Math.max(-1, Math.min(1, side[i])) * 32_767) & 0xffff;
      text += String.fromCharCode(value & 255, value >> 8);
    }
  }
  return btoa(text);
}

const [ffmpeg, ...only] = process.argv.slice(2);
if (!ffmpeg) {
  console.error('Say where ffmpeg is: node scripts/make-clips.mjs <ffmpeg> [clip]...');
  process.exit(1);
}
const wanted = CLIPS.filter(({ name }) => only.length === 0 || only.includes(name));

const built = await build({
  configFile: false,
  logLevel: 'error',
  build: {
    write: false,
    lib: { entry: join(ROOT, 'web/src/sound/all.ts'), formats: ['iife'], name: 'band' },
  },
});
const scratch = mkdtempSync(join(tmpdir(), 'clips-'));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: built[0].output[0].code.replace('var band', 'globalThis.band') });
  for (const clip of wanted) {
    const samples = Buffer.from(await page.evaluate(render, clip), 'base64');
    const raw = join(scratch, `${clip.name}.raw`);
    writeFileSync(raw, samples);
    const file = join(ROOT, 'questions/media', `${clip.name}.mp3`);
    // As loud as the other clips, and gone by the end rather than cut off.
    const fade = `afade=t=out:st=${clip.seconds - 1.2}:d=1.2`;
    const result = spawnSync(
      ffmpeg,
      // prettier-ignore
      ['-loglevel', 'error', '-y', '-f', 's16le', '-ar', String(RATE), '-ac', '2', '-i', raw,
        '-af', `loudnorm=I=-16:TP=-1.5:LRA=11,${fade}`, '-ar', String(RATE), '-b:a', '96k',
        '-map_metadata', '-1', '-id3v2_version', '0', '-bitexact', file],
      { encoding: 'utf8' },
    );
    if (result.status !== 0) throw new Error(`${clip.name}: ${result.stderr}`);
    console.log(`${clip.name}.mp3  ${clip.seconds.toFixed(1)}s  ${Math.round(statSync(file).size / 1000)} KB`);
  }
} finally {
  await browser.close();
  rmSync(scratch, { recursive: true });
}
