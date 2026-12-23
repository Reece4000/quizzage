// The instruments. Every sound in the game is made here from oscillators and noise, so there are no
// files to load and nothing that belongs to anyone else.

/** What an instrument plays into: straight to the speakers, and into the echo of a hall. */
export interface Desk {
  ctx: BaseAudioContext;
  dry: AudioNode;
  hall: AudioNode;
}

/** A, above middle C, is note 69. */
export const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);

const noises = new WeakMap<BaseAudioContext, AudioBuffer>();

function noiseOf(ctx: BaseAudioContext): AudioBuffer {
  const made = noises.get(ctx);
  if (made) return made;
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  noises.set(ctx, buffer);
  return buffer;
}

/** The sound of a hall: noise that dies away. */
function hallOf(ctx: BaseAudioContext): AudioBuffer {
  const seconds = 1.8;
  const buffer = ctx.createBuffer(2, ctx.sampleRate * seconds, ctx.sampleRate);
  for (const side of [0, 1]) {
    const data = buffer.getChannelData(side);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3.2;
    }
  }
  return buffer;
}

/** Takes the boom out: everything the game plays goes through this, and low notes come out softer. */
export function lighten(ctx: BaseAudioContext, out: AudioNode): AudioNode {
  const shelf = ctx.createBiquadFilter();
  shelf.type = 'lowshelf';
  shelf.frequency.value = 220;
  shelf.gain.value = -10;
  shelf.connect(out);
  return shelf;
}

export function deskFor(ctx: BaseAudioContext, out: AudioNode): Desk {
  // Many teams can tap at once. This keeps a pile of sounds from turning into a crackle.
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -14;
  limiter.knee.value = 10;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.2;
  limiter.connect(out);
  const hall = ctx.createConvolver();
  hall.buffer = hallOf(ctx);
  hall.connect(limiter);
  return { ctx, dry: limiter, hall };
}

interface Placed {
  at: number;
  gain: number;
  /** How long until it has died away. */
  length: number;
  attack?: number;
  /** -1 is left, 1 is right. */
  pan?: number;
  panTo?: number;
  echo?: number;
}

/** A channel of the desk that swells, dies away, and is then thrown out. */
function channel(desk: Desk, source: AudioScheduledSourceNode, from: AudioNode, placed: Placed) {
  const { ctx } = desk;
  const { at, gain, length, attack = 0.004, pan = 0, panTo = pan, echo = 0.15 } = placed;
  const swell = ctx.createGain();
  swell.gain.setValueAtTime(0.0001, at);
  swell.gain.exponentialRampToValueAtTime(gain, at + attack);
  swell.gain.exponentialRampToValueAtTime(0.0001, at + Math.max(length, attack + 0.02));
  const side = ctx.createStereoPanner();
  side.pan.setValueAtTime(pan, at);
  side.pan.linearRampToValueAtTime(panTo, at + length);
  from.connect(swell).connect(side).connect(desk.dry);
  const send = ctx.createGain();
  send.gain.value = echo;
  side.connect(send).connect(desk.hall);
  source.start(at);
  source.stop(at + length + 0.05);
  source.addEventListener('ended', () => {
    side.disconnect();
    send.disconnect();
  });
}

interface Tone extends Placed {
  hz: number;
  /** Where it slides to. */
  to?: number;
  type?: OscillatorType;
  detune?: number;
  /** Takes the edge off: a filter that opens and closes with the note. */
  bright?: [from: number, to: number];
}

export function tone(desk: Desk, { hz: pitch, to, type = 'sine', detune = 0, bright, ...placed }: Tone) {
  const { ctx } = desk;
  const { at, length } = placed;
  const source = ctx.createOscillator();
  source.type = type;
  source.detune.value = detune;
  source.frequency.setValueAtTime(pitch, at);
  if (to) source.frequency.exponentialRampToValueAtTime(to, at + length);
  if (!bright) return channel(desk, source, source, placed);
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(bright[0], at);
  filter.frequency.exponentialRampToValueAtTime(bright[1], at + length);
  return channel(desk, source, source.connect(filter), placed);
}

interface Noise extends Placed {
  type?: BiquadFilterType;
  from: number;
  to?: number;
  q?: number;
}

export function noise(desk: Desk, { type = 'bandpass', from, to, q = 1, ...placed }: Noise) {
  const { ctx } = desk;
  const { at, length } = placed;
  const source = ctx.createBufferSource();
  source.buffer = noiseOf(ctx);
  source.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(from, at);
  if (to) filter.frequency.exponentialRampToValueAtTime(to, at + length);
  channel(desk, source, source.connect(filter), placed);
}

// Instruments -----------------------------------------------------------------------------------

/** A little bell: a music box up high, a glockenspiel lower down. */
export function bell(desk: Desk, at: number, note: number, gain = 0.25, length = 1.4, pan = 0) {
  const parts: [number, number, number][] = [
    [1, 1, 1],
    [2, 0.4, 0.6],
    [3.01, 0.22, 0.35],
    [5.43, 0.12, 0.15],
  ];
  for (const [times, loud, long] of parts) {
    const pitch = hz(note) * times;
    if (pitch < 14_000) {
      tone(desk, { at, hz: pitch, gain: gain * loud, length: length * long, pan, echo: 0.3 });
    }
  }
}

/** A string, plucked. */
export function pluck(desk: Desk, at: number, note: number, gain = 0.2, length = 0.35) {
  const pitch = hz(note);
  tone(desk, {
    at, hz: pitch, gain, length, type: 'triangle', echo: 0.2,
    bright: [pitch * 8, pitch * 1.5],
  });
}

export function bass(desk: Desk, at: number, note: number, gain = 0.3, length = 0.4) {
  const pitch = hz(note);
  tone(desk, {
    at, hz: pitch, gain, length, type: 'triangle', echo: 0.05, attack: 0.01,
    bright: [pitch * 6, pitch * 2],
  });
  tone(desk, { at, hz: pitch, gain: gain * 0.6, length, echo: 0, attack: 0.01 });
}

/** Trumpets and trombones. */
export function brass(desk: Desk, at: number, note: number, length: number, gain = 0.12) {
  for (const detune of [-7, 6]) {
    tone(desk, {
      at, hz: hz(note), gain, length, detune, type: 'sawtooth', attack: 0.03, echo: 0.3,
      bright: [hz(note) * 7, hz(note) * 2],
    });
  }
}

export const kick = (desk: Desk, at: number, gain = 0.5) =>
  tone(desk, { at, hz: 150, to: 45, gain, length: 0.22, echo: 0.05 });

export const snare = (desk: Desk, at: number, gain = 0.18) =>
  noise(desk, { at, from: 1800, type: 'highpass', gain, length: 0.12, echo: 0.2 });

export const hat = (desk: Desk, at: number, gain = 0.05) =>
  noise(desk, { at, from: 8000, type: 'highpass', gain, length: 0.05, echo: 0.05 });

export function sleigh(desk: Desk, at: number, gain = 0.06) {
  for (const [i, pitch] of [5200, 6700, 8100].entries()) {
    noise(desk, { at: at + i * 0.012, from: pitch, q: 18, gain: gain * 3, length: 0.16, pan: 0.3 });
  }
}

export function timpani(desk: Desk, at: number, note = 41, gain = 0.5) {
  tone(desk, { at, hz: hz(note) * 1.15, to: hz(note), gain, length: 0.9, echo: 0.4 });
  noise(desk, { at, from: 400, type: 'lowpass', gain: gain * 0.4, length: 0.08 });
}

/** A block of wood: tick, or a lower tock. */
export const wood = (desk: Desk, at: number, pitch: number, gain = 0.2) =>
  tone(desk, { at, hz: pitch, to: pitch * 0.7, gain, length: 0.06, type: 'triangle', echo: 0.2 });

export const snap = (desk: Desk, at: number, gain = 0.2) =>
  noise(desk, { at, from: 2400, q: 3, gain, length: 0.07, echo: 0.5 });

/** A roll on the drum that grows until it stops. */
export function roll(desk: Desk, at: number, length: number, gain = 0.2) {
  const gap = 0.045;
  for (let t = 0; t < length; t += gap) {
    const part = t / length;
    noise(desk, {
      at: at + t, from: 900 + part * 900, q: 0.7, echo: 0.15,
      gain: gain * (0.25 + 0.75 * part), length: 0.07,
    });
  }
}

/** Air rushing past, from one side of the room to the other. */
export function whoosh(desk: Desk, at: number, length = 0.8, gain = 0.5, up = true) {
  const [low, high] = [260, 4200];
  const across = { pan: up ? -0.8 : 0.8, panTo: up ? 0.8 : -0.8, attack: length * 0.45 };
  noise(desk, { at, length, gain, from: up ? low : high, to: up ? high : low, q: 0.9, ...across });
  noise(desk, { at, length, gain: gain * 0.5, from: 120, to: 500, type: 'lowpass', ...across });
}
