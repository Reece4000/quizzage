// What the display sounds like: which effect goes with which moment, and which music with which
// screen. Only the display makes a noise. Phones stay quiet.
import type { Moment } from '../../../game/moments.ts';
import type { RoomStage } from '../../../game/views.ts';
import { EACH_STEP, FIRST_STEP, REVEAL, WINNER } from '../beats.ts';
import { recall, remember } from '../storage.ts';
import { EFFECTS, type EffectName, revealSounds } from './effects.ts';
import { Player, type TuneName } from './music.ts';
import { type Desk, deskFor, lighten } from './synth.ts';

const MUSIC: Partial<Record<RoomStage['name'], TuneName[]>> = {
  lobby: ['jingle', 'halls'],
  joker: ['sneaky'],
  answer: ['suspense'],
  speed: ['carol'],
  scores: ['halls'],
  speedResults: ['jingle'],
};

/** The clip of a music question comes round again after this many seconds of quiet. */
const CLIP_GAP = 1;
/** The view that opens a question takes a moment to get here. Nobody should miss the first note. */
const FIRST_NOTE_MS = 1200;
/** The two clocks don't quite agree, so a clip that has just ended can seem to have this much left. */
const CLIP_END = 0.25;
/** A clip is only moved when it's this far from where it should be. */
const CLIP_DRIFT_MS = 1500;

const LOUD = 0.9;
const MUSIC_LOUD = 0.75;

export type SoundState = 'on' | 'off' | 'waiting';

/** Turns a file into sound. This needs no click, so a clip can be ready before there has been one. */
export const readClip = (bytes: ArrayBuffer): Promise<AudioBuffer> =>
  new OfflineAudioContext(2, 1, 44_100).decodeAudioData(bytes);

export class Sound {
  #ctx: AudioContext | undefined;
  #master: GainNode | undefined;
  #effects: Desk | undefined;
  #music: Desk | undefined;
  #musicLoud: GainNode | undefined;
  #player: Player | undefined;
  #playing = '';
  #wanted: TuneName[] | undefined;
  #muted: boolean;
  /** How many answers have come in on this question. */
  #answers = 0;
  #joined = 0;
  /** The clip that should be heard, and when it began, by performance.now(). */
  #clip: { buffer: AudioBuffer; began: number } | undefined;
  /** The clip that is. */
  #clipOn: { source: AudioBufferSourceNode; gain: GainNode } | undefined;
  readonly #listeners = new Set<() => void>();

  /** `quiet`: starts muted unless someone has said otherwise here. For a second screen in a room. */
  constructor(quiet: boolean) {
    const kept = recall('sound');
    this.#muted = kept === null ? quiet : kept === 'off';
  }

  /** Browsers allow no sound until someone has clicked or pressed something on the page. */
  start(): () => void {
    const wake = () => this.#wake();
    addEventListener('pointerdown', wake);
    addEventListener('keydown', wake);
    // Moved here within the page, after a click: it may be allowed already.
    if (navigator.userActivation?.hasBeenActive) wake();
    return () => {
      removeEventListener('pointerdown', wake);
      removeEventListener('keydown', wake);
      this.#player?.stop(0);
      this.#player = undefined;
      this.#playing = '';
      this.#clip = undefined;
      this.#clipOn = undefined;
      void this.#ctx?.close();
      this.#ctx = undefined;
      this.#effects = undefined;
    };
  }

  #wake(): void {
    if (!this.#ctx) {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      this.#ctx = ctx;
      this.#master = ctx.createGain();
      this.#master.gain.value = this.#muted ? 0 : LOUD;
      this.#master.connect(ctx.destination);
      const game = lighten(ctx, this.#master);
      this.#effects = deskFor(ctx, game);
      this.#musicLoud = ctx.createGain();
      this.#musicLoud.gain.value = MUSIC_LOUD;
      this.#musicLoud.connect(game);
      this.#music = { ctx, dry: this.#musicLoud, hall: this.#musicLoud };
      ctx.addEventListener('statechange', () => {
        this.#playClip();
        this.#tell();
      });
    }
    if (this.#ctx.state !== 'running') void this.#ctx.resume();
    this.#score();
    this.#tell();
  }

  #tell(): void {
    for (const listener of this.#listeners) listener();
  }

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  readonly state = (): SoundState =>
    this.#muted ? 'off' : this.#ctx?.state === 'running' ? 'on' : 'waiting';

  toggle(): void {
    this.#muted = !this.#muted;
    remember('sound', this.#muted ? 'off' : 'on');
    if (this.#ctx && this.#master) {
      this.#master.gain.setTargetAtTime(this.#muted ? 0 : LOUD, this.#ctx.currentTime, 0.02);
    }
    if (!this.#muted) this.play('hello');
    this.#tell();
  }

  play(name: EffectName, after = 0, n?: number): void {
    if (this.#muted || !this.#effects || this.#ctx?.state !== 'running') return;
    const at = this.#ctx.currentTime + 0.01 + after;
    (EFFECTS[name] as (desk: Desk, at: number, n?: number) => void)(this.#effects, at, n);
  }

  /** Pulls the music back for something louder. */
  #duck(seconds: number): void {
    if (!this.#ctx || !this.#musicLoud) return;
    const { currentTime } = this.#ctx;
    const { gain } = this.#musicLoud;
    gain.cancelScheduledValues(currentTime);
    gain.setTargetAtTime(MUSIC_LOUD * 0.3, currentTime, 0.05);
    gain.setTargetAtTime(MUSIC_LOUD, currentTime + seconds, 0.3);
  }

  /**
   * Plays a clip from `at` milliseconds in, over and over, until it's told null. If the browser is
   * still waiting for a click, it begins where it should be by then.
   */
  clip(buffer: AudioBuffer | null, at = 0): void {
    const began = performance.now() - (at < FIRST_NOTE_MS ? 0 : at);
    const same = buffer !== null && this.#clip?.buffer === buffer;
    if (same && Math.abs((this.#clip?.began ?? 0) - began) < CLIP_DRIFT_MS) return;
    this.#clip = buffer ? { buffer, began } : undefined;
    this.#playClip();
  }

  #playClip(): void {
    const before = this.#clipOn;
    this.#clipOn = undefined;
    const ctx = this.#ctx;
    if (!ctx || !this.#master) return;
    const now = ctx.currentTime;
    if (before) {
      before.gain.gain.cancelScheduledValues(now);
      before.gain.gain.setTargetAtTime(0, now, 0.06);
      before.source.stop(now + 0.5);
    }
    if (!this.#clip || ctx.state !== 'running') return;
    const { buffer, began } = this.#clip;
    const round = buffer.duration + CLIP_GAP;
    const at = ((performance.now() - began) / 1000) % round;
    const heard = at < buffer.duration - CLIP_END;
    const start = heard ? now : now + round - at;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(1, start + 0.02);
    source.connect(gain).connect(this.#master);
    source.start(start, heard ? at : 0);
    source.addEventListener('ended', () => {
      gain.disconnect();
      if (this.#clipOn?.source === source) this.#playClip();
    });
    this.#clipOn = { source, gain };
  }

  /** The music that goes with a screen. A pause stops it, and a clip has the room to itself. */
  scene(stage: RoomStage['name'], paused: boolean, clip: boolean): void {
    // The winner's tune starts when there is a winner: see 'podium'.
    if (stage === 'final' && this.#playing === 'wish') return;
    this.#wanted = paused || clip ? undefined : MUSIC[stage];
    this.#score();
  }

  #score(): void {
    const name = this.#wanted?.join(' ') ?? '';
    if (!this.#music || !this.#ctx || name === this.#playing) return;
    this.#player?.stop();
    this.#player = this.#wanted
      ? new Player(this.#music, this.#wanted, this.#ctx.currentTime + 0.5)
      : undefined;
    this.#playing = name;
  }

  hear(moment: Moment): void {
    switch (moment.name) {
      case 'team-joined':
        this.play('joined', 0, this.#joined);
        this.#joined += 1;
        break;
      case 'team-dropped':
        this.play('dropped');
        break;
      case 'team-back':
        this.play('back');
        break;
      case 'round-opened':
        this.play('whoosh');
        this.play('opening', 0.45);
        break;
      case 'count-in':
        this.play('countIn', 0, moment.left);
        break;
      case 'race-started':
        this.#answers = 0;
        this.play('go');
        break;
      case 'jokers-opened':
        this.play('deal');
        break;
      case 'team-ready':
        this.play('ready');
        break;
      case 'question-opened':
        this.#answers = 0;
        if (!moment.clip) this.play('ask');
        break;
      case 'team-answered':
        this.play('locked', 0, this.#answers);
        this.#answers += 1;
        break;
      case 'team-finished':
        this.#duck(0.8);
        this.play('finished', 0, this.#answers);
        break;
      case 'last-seconds':
        // The race hurries up, too.
        if (this.#player) this.#player.pace = 1 + (6 - moment.left) * 0.05;
        this.play('tick', 0, moment.left);
        break;
      case 'reveal': {
        const jokers = moment.plays.slice(0, 4).map(({ joker }) => joker);
        revealSounds((name, after, n) => this.play(name, after, n), moment.right, jokers);
        break;
      }
      case 'scores-moved':
        this.play('scores', REVEAL.scores);
        break;
      case 'round-won':
        this.#duck(2.2);
        this.play('whoosh');
        this.play('roundWon', 0.5);
        break;
      case 'game-won':
        this.play('whoosh');
        this.play('drumroll', 0.45, FIRST_STEP - 0.45);
        break;
      case 'podium':
        if (moment.place === 1) {
          this.play('champion');
          this.#wanted = ['wish'];
          setTimeout(() => {
            if (this.#wanted?.[0] === 'wish') this.#score();
          }, 2600);
        } else {
          this.play('step', 0, moment.place);
          const gap = EACH_STEP + (moment.place === 2 ? WINNER : 0);
          this.play('drumroll', 0.6, gap - 0.6);
        }
        break;
      case 'paused':
        this.play('paused');
        break;
      case 'unpaused':
        this.play('unpaused');
        break;
    }
  }
}
