// Plays every sound and every tune into a file that nobody hears, and measures it: that it makes a
// noise, that it isn't so loud that it crackles, that it doesn't boom, and that it ends.
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { build } from 'vite';
import type * as Effects from '../../web/src/sound/effects.ts';
import type * as Music from '../../web/src/sound/music.ts';
import type * as Synth from '../../web/src/sound/synth.ts';

declare const band: typeof Effects & typeof Music & typeof Synth;

interface Measured {
  name: string;
  peak: number;
  /** How loud it is on the whole, in the loudest tenth of a second. */
  loud: number;
  /** How much of it is below 150 Hz, where it booms: from 0 to 1. */
  boom: number;
  /** When it was last heard, in seconds. */
  until: number;
}

const ENTRY = fileURLToPath(new URL('../../web/src/sound/all.ts', import.meta.url));

test('every sound can be heard, and none is too loud', async ({ page }) => {
  const built = await build({
    configFile: false,
    logLevel: 'error',
    build: { write: false, lib: { entry: ENTRY, formats: ['iife'], name: 'band' } },
  });
  const [bundle] = Array.isArray(built) ? built : [built];
  const script = bundle && 'output' in bundle ? bundle.output[0].code : '';
  await page.addScriptTag({ content: script });

  const measured = await page.evaluate(async (): Promise<Measured[]> => {
    const RATE = 44_100;
    /** Of all of it, or of what is below so many Hz. */
    const energy = async (sound: AudioBuffer, below?: number) => {
      const ctx = new OfflineAudioContext(1, sound.length, RATE);
      const source = ctx.createBufferSource();
      source.buffer = sound;
      let last: AudioNode = source;
      if (below) {
        for (const q of [-5.3, 2.3]) {
          const filter = ctx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.value = below;
          // In decibels. Together these two are flat up to the frequency, and steep above it.
          filter.Q.value = q;
          last = last.connect(filter);
        }
      }
      last.connect(ctx.destination);
      source.start();
      const data = (await ctx.startRendering()).getChannelData(0);
      return data.reduce((sum, value) => sum + value * value, 0);
    };
    const measure = async (
      name: string,
      seconds: number,
      play: (desk: Synth.Desk) => void,
    ): Promise<Measured> => {
      const ctx = new OfflineAudioContext(2, seconds * RATE, RATE);
      play(band.deskFor(ctx, band.lighten(ctx, ctx.destination)));
      const heard = await ctx.startRendering();
      const boom = (await energy(heard, 150)) / (await energy(heard));
      const sides = [heard.getChannelData(0), heard.getChannelData(1)];
      let [peak, loud, until] = [0, 0, 0];
      const part = RATE / 10;
      for (let from = 0; from + part <= heard.length; from += part) {
        for (const side of sides) {
          let sum = 0;
          for (const value of side.subarray(from, from + part)) {
            peak = Math.max(peak, Math.abs(value));
            sum += value * value;
          }
          const level = Math.sqrt(sum / part);
          loud = Math.max(loud, level);
          if (level > 0.002) until = (from + part) / RATE;
        }
      }
      return { name, peak, loud, boom, until };
    };
    const all: Measured[] = [];
    for (const [name, effect] of Object.entries(band.EFFECTS)) {
      all.push(await measure(name, 7, (desk) => effect(desk, 0.2)));
    }
    // The loudest the game gets: a whole room answering at once, with every joker at the end.
    all.push(
      await measure('a crowd', 7, (desk) => {
        for (let i = 0; i < 30; i++) band.EFFECTS.locked(desk, 0.2 + i * 0.01, i);
        band.revealSounds(
          (name, after, n) => (band.EFFECTS[name] as Effects.Effect)(desk, 0.5 + after, n),
          1,
          ['thief', 'block', 'double', 'fifty'],
        );
      }),
    );
    for (const [name, tune] of Object.entries(band.TUNES)) {
      const beat = 60 / tune.bpm;
      all.push(
        await measure(`tune: ${name}`, tune.beats * beat + 2, (desk) => {
          for (const note of tune.notes) note.play(desk, 0.1 + note.beat * beat);
        }),
      );
    }
    return all;
  });

  console.table(
    measured.map(({ name, ...rest }) => ({
      name,
      ...Object.fromEntries(Object.entries(rest).map(([key, value]) => [key, value.toFixed(3)])),
    })),
  );
  for (const { name, peak, loud, boom, until } of measured) {
    const tune = name.startsWith('tune');
    expect.soft(peak, `${name} crackles`).toBeLessThan(1);
    expect.soft(loud, `${name} is too quiet`).toBeGreaterThan(tune ? 0.015 : 0.03);
    if (tune) expect.soft(boom, `${name} is mostly bass`).toBeLessThan(0.35);
    if (!tune) expect.soft(until, `${name} goes on for too long`).toBeLessThan(5);
  }
});
