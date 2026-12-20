// Where someone with the key starts a game or carries on with one, on the display or the remote.
import { type FormEvent, useState } from 'react';
import { MAX_ROOM_NAME } from '../../game/protocol.ts';
import { madeUpName } from '../../game/words.ts';
import { useConnection, useGame } from './game.tsx';
import { Message, OfflineNote } from './parts.tsx';
import { forget } from './storage.ts';

export function Home({ at }: { at: 'screen' | 'host' }) {
  const { games, problem } = useGame();
  const connection = useConnection();
  const [name, setName] = useState(() => madeUpName(Math.random));
  const create = (event: FormEvent) => {
    event.preventDefault();
    connection.create(name.trim());
  };
  return (
    <main className="host">
      <OfflineNote />
      {games ? (
        <div className="message">
          <p className="big-emoji">🎄</p>
          <h1>Quizzage</h1>
          <form className="join" onSubmit={create}>
            <label>
              Name of the quiz
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={MAX_ROOM_NAME}
                autoComplete="off"
                autoCapitalize="words"
              />
            </label>
            <button type="submit" className="main">
              New game
            </button>
          </form>
          {problem && <p role="alert">{problem}</p>}
          {games.length > 0 && (
            <>
              <h2>Or carry on with</h2>
              {games.map(({ code, name: called, teams, started }) => (
                <a className="button" key={code} href={`/${at}/${code}`}>
                  <b>{called}</b> {code}, {teams} {teams === 1 ? 'team' : 'teams'}
                  {started ? ', started' : ''}
                </a>
              ))}
            </>
          )}
          <button
            type="button"
            className="quiet"
            onClick={() => {
              forget('key');
              location.assign('/');
            }}
          >
            Sign out
          </button>
        </div>
      ) : (
        <Message title="Finding the quiz…" />
      )}
    </main>
  );
}

/** For the quiz master. Teams never need this: the code on the big screen is all it takes. */
export function SignIn({
  title,
  wrong,
  onPassword,
}: {
  title: string;
  wrong: boolean;
  onPassword: (password: string) => void;
}) {
  const [password, setPassword] = useState('');
  const go = (event: FormEvent) => {
    event.preventDefault();
    if (password.trim()) onPassword(password.trim());
  };
  return (
    <main className="host">
      <form className="join" onSubmit={go}>
        <h1>{title}</h1>
        {/* A name to keep the password under, for browsers that offer to. */}
        <input type="text" autoComplete="username" value="quiz master" readOnly hidden />
        <label>
          Password
          <input
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            type="password"
            autoComplete="current-password"
          />
        </label>
        {wrong && <p role="alert">That isn’t the password.</p>}
        <button type="submit" className="main" disabled={!password.trim()}>
          Sign in
        </button>
        <a className="button quiet" href="/">
          Join a quiz instead
        </a>
      </form>
    </main>
  );
}
