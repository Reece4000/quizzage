// How the display moves: rows that glide to their new places, numbers that climb, a curtain between
// screens, and snow and confetti. All of it keeps still for people who ask for less movement.
import { type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { ScreenView } from '../../game/views.ts';
import { score } from '../../game/words.ts';
import { CURTAIN } from './beats.ts';

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Rows with a data-id glide from where they were to where they are now, `wait` seconds later. */
export function useGlide<T extends HTMLElement>(wait: number) {
  const list = useRef<T>(null);
  const spots = useRef(new Map<string, { x: number; y: number }>());
  useLayoutEffect(() => {
    const before = spots.current;
    const after = new Map<string, { x: number; y: number }>();
    for (const row of list.current?.querySelectorAll<HTMLElement>('[data-id]') ?? []) {
      const id = row.dataset.id ?? '';
      const now = { x: row.offsetLeft, y: row.offsetTop };
      const was = before.get(id);
      after.set(id, now);
      if (!was || (was.x === now.x && was.y === now.y) || still()) continue;
      const from = `translate(${was.x - now.x}px, ${was.y - now.y}px)`;
      row.animate([{ transform: from, zIndex: 1 }, { transform: 'none', zIndex: 1 }], {
        duration: 700,
        delay: wait * 1000,
        fill: 'backwards',
        easing: 'cubic-bezier(0.5, 0, 0.2, 1.2)',
      });
    }
    spots.current = after;
  });
  return list;
}

const CLIMB_MS = 600;

/** A score that climbs, or falls, to its new value. */
export function Climbing({ value, wait = 0 }: { value: number; wait?: number }) {
  const [shown, setShown] = useState(value);
  const now = useRef(value);
  useEffect(() => {
    const from = now.current;
    if (from === value) return undefined;
    const start = performance.now() + (still() ? -CLIMB_MS : wait * 1000);
    let frame = requestAnimationFrame(function climb(time) {
      const part = Math.min(1, Math.max(0, (time - start) / CLIMB_MS));
      now.current = Math.round(from + (value - from) * part);
      setShown(now.current);
      if (part < 1) frame = requestAnimationFrame(climb);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, wait]);
  return <>{score(shown)}</>;
}

/** What it was before, until `wait` seconds after it changes. */
export function Later({ value, wait }: { value: number; wait: number }) {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setShown(value), still() ? 0 : wait * 1000);
    return () => clearTimeout(timer);
  }, [value, wait]);
  return <>{shown}</>;
}

/** The screens that the curtain sweeps in. The rest follow on from the one before. */
const BEHIND_CURTAIN = new Set<ScreenView['stage']['name']>([
  'intro',
  'scores',
  'speedResults',
  'final',
]);

/** What to show: the screen before this one for as long as the curtain takes to close over it. */
export function useCurtain(view: ScreenView): { shown: ScreenView; curtain: number | null } {
  const [shown, setShown] = useState(view);
  const [first] = useState(view.step);
  const [open, setOpen] = useState(view.step);
  const sweeps = BEHIND_CURTAIN.has(view.stage.name) && view.step !== first;
  const closing = sweeps && view.step !== open && !still();
  if (!closing && shown !== view) setShown(view);
  useEffect(() => {
    const timer = setTimeout(() => setOpen(view.step), CURTAIN * 1000);
    return () => clearTimeout(timer);
  }, [view.step]);
  return { shown: closing ? shown : view, curtain: sweeps ? view.step : null };
}

// Snow and confetti -----------------------------------------------------------------------------

interface Fleck {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  turn: number;
  spin: number;
  colour: string;
  /** Seconds left. Snow has no end. */
  life: number;
}

const COLOURS = ['#c62839', '#f5bd45', '#fff8ec', '#1f5fbf', '#2fa36b', '#cdb8ea'];
const between = (low: number, high: number) => low + Math.random() * (high - low);

class Flecks {
  readonly #canvas: HTMLCanvasElement;
  readonly #snow: boolean;
  #flecks: Fleck[] = [];
  #wind = 0;
  #frame = 0;
  #last = 0;
  #rainUntil = 0;

  constructor(canvas: HTMLCanvasElement, snow: boolean) {
    this.#canvas = canvas;
    this.#snow = snow;
    this.#fit();
    if (snow) {
      this.#flecks = Array.from({ length: 80 }, () => this.#flake());
      this.#run();
    }
  }

  #fit(): void {
    this.#canvas.width = innerWidth;
    this.#canvas.height = innerHeight;
  }

  #flake(): Fleck {
    const near = Math.random();
    return {
      x: between(0, innerWidth), y: between(0, innerHeight),
      vx: between(-12, 12), vy: 18 + near * 42, size: (1 + near * 3) * (innerHeight / 900),
      turn: 0,
      spin: 0,
      colour: `rgb(255 255 255 / ${0.08 + near * 0.2})`,
      life: Infinity,
    };
  }

  #run(): void {
    if (this.#frame) return;
    this.#last = performance.now();
    this.#frame = requestAnimationFrame((time) => this.#draw(time));
  }

  #draw(time: number): void {
    const pen = this.#canvas.getContext('2d');
    const { width, height } = this.#canvas;
    if (width !== innerWidth || height !== innerHeight) this.#fit();
    // A tab that was away for a while doesn't make up for it in one go.
    const past = Math.min(0.05, (time - this.#last) / 1000);
    this.#last = time;
    this.#frame = 0;
    if (!pen) return;
    if (time < this.#rainUntil) {
      for (let i = 0; i < 3; i++) this.#add(between(0, width), -20, between(-40, 40), between(60, 200), 5);
    }
    this.#wind *= 0.96;
    pen.clearRect(0, 0, width, height);
    for (const fleck of this.#flecks) {
      fleck.x += (fleck.vx + this.#wind) * past;
      fleck.y += fleck.vy * past;
      pen.fillStyle = fleck.colour;
      if (this.#snow) {
        fleck.x = (fleck.x + width) % width;
        if (fleck.y > height + 5) fleck.y = -5;
        pen.beginPath();
        pen.arc(fleck.x, fleck.y, fleck.size, 0, Math.PI * 2);
        pen.fill();
      } else {
        fleck.life -= past;
        fleck.vy += 520 * past;
        fleck.vx *= 1 - 1.4 * past;
        // Paper flutters: it never falls faster than this.
        fleck.vy = Math.min(fleck.vy, 260);
        fleck.turn += fleck.spin * past;
        pen.save();
        pen.globalAlpha = Math.min(1, Math.max(0, fleck.life));
        pen.translate(fleck.x, fleck.y);
        pen.rotate(fleck.turn);
        pen.scale(1, Math.cos(fleck.turn * 2.3));
        pen.fillRect(-fleck.size / 2, -fleck.size / 3, fleck.size, fleck.size * 0.66);
        pen.restore();
      }
    }
    if (!this.#snow) {
      this.#flecks = this.#flecks.filter(({ life, y }) => life > 0 && y < height + 30);
    }
    if (this.#flecks.length > 0 || time < this.#rainUntil) this.#run();
  }

  #add(x: number, y: number, vx: number, vy: number, life: number): void {
    const colour = COLOURS[Math.floor(Math.random() * COLOURS.length)] ?? '#fff';
    const size = between(0.008, 0.018) * innerHeight;
    const fleck = { x, y, vx, vy, size, life, colour };
    this.#flecks.push({ ...fleck, turn: between(0, 6), spin: between(-8, 8) });
  }

  gust(): void {
    this.#wind = innerWidth * 0.9;
  }

  burst(x: number, y: number, count: number): void {
    const force = innerHeight * 0.9;
    for (let i = 0; i < count; i++) {
      const angle = between(0, Math.PI * 2);
      const speed = force * between(0.15, 1);
      this.#add(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed - force * 0.35, between(1.2, 2.6));
    }
    this.#run();
  }

  rain(seconds: number): void {
    this.#rainUntil = performance.now() + seconds * 1000;
    this.#run();
  }

  stop(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#rainUntil = 0;
  }
}

export interface SkyHandle {
  gust: () => void;
  /** Confetti from the middle of something on the page. */
  burst: (from: string, count: number) => void;
  rain: (seconds: number) => void;
}

/** Snow behind everything, and confetti in front of it. */
export function Sky({ snow = true, ref }: { snow?: boolean; ref: Ref<SkyHandle> }) {
  const back = useRef<HTMLCanvasElement>(null);
  const front = useRef<HTMLCanvasElement>(null);
  const flecks = useRef<{ snow?: Flecks; paper?: Flecks }>({});
  useEffect(() => {
    if (still() || !front.current) return undefined;
    const made: { snow?: Flecks; paper?: Flecks } = { paper: new Flecks(front.current, false) };
    if (back.current) made.snow = new Flecks(back.current, true);
    flecks.current = made;
    return () => {
      made.snow?.stop();
      made.paper?.stop();
      flecks.current = {};
    };
  }, []);
  useImperativeHandle(
    ref,
    () => ({
      gust: () => flecks.current.snow?.gust(),
      burst: (from, count) => {
        const box = document.querySelector(from)?.getBoundingClientRect();
        if (box) flecks.current.paper?.burst(box.x + box.width / 2, box.y + box.height / 2, count);
      },
      rain: (seconds) => flecks.current.paper?.rain(seconds),
    }),
    [],
  );
  return (
    <>
      {snow && <canvas ref={back} className="sky back" aria-hidden="true" />}
      <canvas ref={front} className="sky front" aria-hidden="true" />
    </>
  );
}
