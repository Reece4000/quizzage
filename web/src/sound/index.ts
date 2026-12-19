// What the display sounds like: which effect goes with which moment, and which music with which
// screen. Only the display makes a noise. Phones stay quiet.
import type { Moment } from '../../../game/moments.ts';
import type { RoomStage } from '../../../game/views.ts';
import { EACH_STEP, FIRST_STEP, REVEAL, WINNER } from '../beats.ts';
import { recall, remember } from '../storage.ts';
import { EFFECTS, type EffectName, revealSounds } from './effects.ts';
import { Player, type TuneName } from './music.ts';
import { type Desk, deskFor } from './synth.ts';

const MUSIC: Partial<Record<RoomStage['name'], TuneName[]>> = {
  lobby: ['jingle', 'halls'],
  joker: ['sneaky'],
  answer: ['suspense'],
  speed: ['carol'],
  scores: ['halls'],
  speedResults: ['jingle'],
};

const LOUD = 0.9;
const MUSIC_LOUD = 0.75;

export type SoundState = 'on' | 'off' | 'waiting';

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
      this.#effects = deskFor(ctx, this.#master);
      this.#musicLoud = ctx.createGain();
      this.#musicLoud.gain.value = MUSIC_LOUD;
      this.#musicLoud.connect(this.#master);
      this.#music = { ctx, dry: this.#musicLoud, hall: this.#musicLoud };
      ctx.addEventListener('statechange', () => this.#tell());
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

  /** The music that goes with a screen. A pause stops it. */
  scene(stage: RoomStage['name'], paused: boolean): void {
    // The winner's tune starts when there is a winner: see 'podium'.
    if (stage === 'final' && this.#playing === 'wish') return;
    this.#wanted = paused ? undefined : MUSIC[stage];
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
        this.play('ask');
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
