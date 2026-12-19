// The one place on the shared display that hears each moment as it happens: a team joining or
// dropping, a joker, a question, an answer, the last seconds, the reveal, the scores, the winners.
// For sound or movement, act on the moment in `hear` (see Screen.tsx). Browsers only allow sound
// after a click on the page, and creating or starting a game on the display is that click.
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

  // The last seconds aren't in any view: they are just time going by.
  const ticking = view?.stage.name === 'answer' || view?.stage.name === 'speed';
  const deadline = ticking && view.clock?.stoppedAt === null ? view.clock.deadline : null;
  useEffect(() => {
    if (deadline === null) return undefined;
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (let left = LAST_SECONDS; left > 0; left--) {
      const wait = deadline - left * 1000 - connection.now();
      if (wait >= 0) timers.push(setTimeout(() => hear({ name: 'last-seconds', left }), wait));
    }
    return () => timers.forEach(clearTimeout);
  }, [connection, deadline, hear]);
}
