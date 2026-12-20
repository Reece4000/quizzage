// A page to try out every sound and tune, at /sounds. Good for setting the volume before a game.
import { useEffect, useRef, useState } from 'react';
import { JOKERS } from '../../game/types.ts';
import { EFFECTS, type EffectName, revealSounds } from './sound/effects.ts';
import { Player, TUNES, type TuneName } from './sound/music.ts';
import { type Desk, deskFor } from './sound/synth.ts';

const named = <T extends object>(from: T) => Object.keys(from) as (keyof T)[];

export function Sounds() {
  const desk = useRef<Desk | null>(null);
  const player = useRef<Player | null>(null);
  const [tune, setTune] = useState<TuneName | null>(null);
  useEffect(() => () => player.current?.stop(0), []);

  const now = () => {
    if (!desk.current) {
      const ctx = new AudioContext();
      desk.current = deskFor(ctx, ctx.destination);
    }
    return desk.current;
  };
  const play = (name: EffectName, after = 0, n?: number) => {
    const to = now();
    const effect = EFFECTS[name] as (desk: Desk, at: number, n?: number) => void;
    effect(to, to.ctx.currentTime + 0.02 + after, n);
  };
  const start = (name: TuneName) => {
    player.current?.stop();
    const same = tune === name;
    const to = now();
    player.current = same ? null : new Player(to, [name], to.ctx.currentTime + 0.1);
    setTune(same ? null : name);
  };
  return (
    <main className="host">
      <h1>Every sound</h1>
      <h2>Music</h2>
      <div className="chips">
        {named(TUNES).map((name) => (
          <button type="button" key={name} aria-pressed={tune === name} onClick={() => start(name)}>
            {tune === name ? '◼' : '▶'} {name}
          </button>
        ))}
      </div>
      <h2>Effects</h2>
      <div className="chips">
        {named(EFFECTS).map((name) => (
          <button type="button" key={name} onClick={() => play(name)}>
            {name}
          </button>
        ))}
      </div>
      <h2>A whole reveal</h2>
      <div className="chips">
        <button type="button" onClick={() => revealSounds(play, 1, [...JOKERS])}>
          Somebody was right
        </button>
        <button type="button" onClick={() => revealSounds(play, 0, [])}>
          Nobody was
        </button>
      </div>
    </main>
  );
}
