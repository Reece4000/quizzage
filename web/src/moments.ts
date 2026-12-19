// The one place on the shared display that hears each moment as it happens: a team joining or
// dropping, a question, an answer, the last seconds, the reveal, the scores, the winners. What is
// done about each is in `hear` in Screen.tsx, and what it sounds like is in sound/index.ts.
import { useEffect, useRef } from 'react';
import { LAST_SECONDS, type Moment, momentsBetween } from '../../game/moments.ts';
import type { ScreenView } from '../../game/views.ts';
import { useConnection } from './game.tsx';

export function useMoments(view: ScreenView | null, hear: (moment: Moment) => void): void {
  const connection = useConnection();
  const last = useRef<ScreenView | null>(null);
  useEffect(() => {
    if (!view || view === last.current) return;
    const moments = momentsBetween(last.current, view);
    last.current = view;
    for (const moment of moments) hear(moment);
  }, [view, hear]);

  // Seconds aren't in any view: they are just time going by.
  const stage = view?.stage.name;
  const from = stage === 'countdown' ? 3 : stage === 'answer' || stage === 'speed' ? LAST_SECONDS : 0;
  const deadline = from > 0 && view?.clock?.stoppedAt === null ? view.clock.deadline : null;
  useEffect(() => {
    if (deadline === null) return undefined;
    const name = from === 3 ? 'count-in' : 'last-seconds';
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (let left = from; left > 0; left--) {
      const wait = deadline - left * 1000 - connection.now();
      // The first of a 3, 2, 1 is due at the very moment we hear of it.
      if (wait >= -300) timers.push(setTimeout(() => hear({ name, left }), Math.max(0, wait)));
    }
    return () => timers.forEach(clearTimeout);
  }, [connection, deadline, from, hear]);
}
