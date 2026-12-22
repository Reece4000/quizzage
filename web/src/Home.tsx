// Where someone with the key starts a game or carries on with one, on the display or the remote.
import { type FormEvent, useState } from 'react';
import { MAX_ROOM_NAME, type OfferedSet } from '../../game/protocol.ts';
import { EVERYTHING } from '../../game/sets.ts';
import { MEDIA, type MediaKind } from '../../game/types.ts';
import { madeUpName } from '../../game/words.ts';
import { useConnection, useGame } from './game.tsx';
import { Message, OfflineNote } from './parts.tsx';
import { forget } from './storage.ts';

export function Home({ at }: { at: 'screen' | 'host' }) {
  const { games, sets, problem } = useGame();
  const connection = useConnection();
  const [name, setName] = useState(() => madeUpName(Math.random));
  const [picked, setPicked] = useState(EVERYTHING.id);
  const [wanted, setWanted] = useState<Record<MediaKind, boolean>>({ picture: true, music: true });
  // The file of sets may have changed since the page was opened.
  const set = sets.some(({ id, enough }) => id === picked && enough) ? picked : EVERYTHING.id;
  const extras = sets.find(({ id }) => id === set)?.extras ?? [];
  const on = (kind: MediaKind) => wanted[kind] && extras.includes(kind);
  const create = (event: FormEvent) => {
    event.preventDefault();
    connection.create({ name: name.trim(), set, picture: on('picture'), music: on('music') });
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
            <PickSet sets={sets} chosen={set} onPick={setPicked} />
            <fieldset>
              <legend>Extra rounds</legend>
              <div className="picks extras">
                {MEDIA.map((kind) => (
                  <label key={kind}>
                    <input
                      type="checkbox"
                      role="switch"
                      checked={on(kind)}
                      aria-checked={on(kind)}
                      disabled={!extras.includes(kind)}
                      onChange={() => setWanted({ ...wanted, [kind]: !wanted[kind] })}
                    />
                    <span>
                      {EXTRAS[kind].name}
                      {!extras.includes(kind) && <small>{EXTRAS[kind].tooFew}</small>}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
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

const EXTRAS: Record<MediaKind, { name: string; tooFew: string }> = {
  picture: { name: '🖼️ Picture round', tooFew: 'Too few pictures in this set' },
  music: { name: '🎵 Music round', tooFew: 'Too few clips in this set' },
};

function PickSet({
  sets,
  chosen,
  onPick,
}: {
  sets: OfferedSet[];
  chosen: string;
  onPick: (id: string) => void;
}) {
  return (
    <fieldset>
      <legend>Questions about</legend>
      <div className="picks sets">
        {sets.map(({ id, name, emoji, enough }) => (
          <label key={id}>
            <input
              type="radio"
              name="set"
              checked={chosen === id}
              disabled={!enough}
              onChange={() => onPick(id)}
            />
            <span>
              {emoji} {name}
              {!enough && <small>Too few questions for a game</small>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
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
