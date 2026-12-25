// Where someone with the key starts a game or carries on with one, on the display or the remote.
import { type FormEvent, useState } from 'react';
import {
  MAX_ROOM_NAME,
  type OfferedSet,
  type SignInProblem,
  type SignInStatus,
} from '../../game/protocol.ts';
import { EVERYTHING } from '../../game/sets.ts';
import { MEDIA, type MediaKind } from '../../game/types.ts';
import { madeUpName } from '../../game/words.ts';
import { signOut } from './account.ts';
import { useConnection, useGame } from './game.tsx';
import { Message, OfflineNote } from './parts.tsx';

export function Home({ at }: { at: 'screen' | 'host' }) {
  const { games, sets, problem } = useGame();
  const connection = useConnection();
  const [name, setName] = useState(() => madeUpName(Math.random));
  const [picked, setPicked] = useState(EVERYTHING.id);
  const [wanted, setWanted] = useState<Record<MediaKind, boolean>>({ picture: true, music: true });
  const [stillIn, setStillIn] = useState(false);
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
            onClick={async () => {
              if (await signOut()) location.assign('/');
              else setStillIn(true);
            }}
          >
            Sign out
          </button>
          {stillIn && <p role="alert">You’re still signed in. Please try again.</p>}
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

const PROBLEMS: Record<SignInProblem, (who: string) => string> = {
  'not-allowed': (who) => `${who} can’t run quizzes here.`,
  unverified: (who) => `Google hasn’t checked that ${who} is yours, so it can’t be used here.`,
  cancelled: () => 'You didn’t finish signing in.',
  expired: () => 'That took too long, or was already used. Please try again.',
  'too-many-tries': () => 'Too many tries. Wait a minute, then try again.',
  failed: () => 'Signing in with Google didn’t work. Please try again.',
};

/** For the quiz master, where the server uses Google. The server decides whose account will do. */
export function GoogleSignIn({ title, status }: { title: string; status: SignInStatus }) {
  const { google, problem } = status;
  const another = problem?.why === 'not-allowed' || problem?.why === 'unverified';
  return (
    <main className="host">
      <div className="join">
        <h1>{title}</h1>
        {problem && <p role="alert">{PROBLEMS[problem.why](problem.email ?? 'That account')}</p>}
        <a
          className="button google"
          href={`${google}?next=${encodeURIComponent(location.pathname)}`}
        >
          <GoogleLogo />
          {another ? 'Choose another account' : 'Sign in with Google'}
        </a>
        <a className="button quiet" href="/">
          Join a quiz instead
        </a>
      </div>
    </main>
  );
}

const GoogleLogo = () => (
  <svg viewBox="0 0 48 48" aria-hidden="true">
    <path
      fill="#ea4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285f4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#fbbc05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34a853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
);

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
