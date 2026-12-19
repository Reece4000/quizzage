// Where someone with the key starts a game or carries on with one, on the display or the remote.
import { type FormEvent, useState } from 'react';
import { useConnection, useGame } from './game.tsx';
import { Message, OfflineNote } from './parts.tsx';

export function Home({ at }: { at: 'screen' | 'host' }) {
  const { games, problem } = useGame();
  const connection = useConnection();
  return (
    <main className="host">
      <OfflineNote />
      {games ? (
        <div className="message">
          <p className="big-emoji">🎄</p>
          <h1>Quizzage</h1>
          <button type="button" className="main" onClick={() => connection.create()}>
            New game
          </button>
          {problem && <p role="alert">{problem}</p>}
          {games.length > 0 && (
            <>
              <h2>Or carry on with</h2>
              {games.map(({ code, teams, started }) => (
                <a className="button" key={code} href={`/${at}/${code}`}>
                  <b>{code}</b> {teams} {teams === 1 ? 'team' : 'teams'}
                  {started ? ', started' : ''}
                </a>
              ))}
            </>
          )}
        </div>
      ) : (
        <Message title="Finding the quiz…" />
      )}
    </main>
  );
}

export function AskForKey({
  title,
  wrong,
  onKey,
}: {
  title: string;
  wrong: boolean;
  onKey: (key: string) => void;
}) {
  const [key, setKey] = useState('');
  const go = (event: FormEvent) => {
    event.preventDefault();
    if (key.trim()) onKey(key.trim());
  };
  return (
    <main className="host">
      <form className="join" onSubmit={go}>
        <h1>{title}</h1>
        <label>
          Your key
          <input
            value={key}
            onChange={(event) => setKey(event.target.value)}
            type="password"
            autoComplete="current-password"
          />
        </label>
        {wrong && <p role="alert">That isn’t the key. It’s where you started quizzage.</p>}
        <button type="submit" className="main" disabled={!key.trim()}>
          Go
        </button>
        <a className="button quiet" href="/watch">
          Just watch a game
        </a>
      </form>
    </main>
  );
}
