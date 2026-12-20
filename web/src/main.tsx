import { type FormEvent, lazy, type ReactNode, StrictMode, Suspense, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { type ClientMessage, CODE, type Refusal } from '../../game/protocol.ts';
import { randomId } from './connection.ts';
import { Connected, useGame } from './game.tsx';
import { Phone } from './Phone.tsx';
import { forget, recall, remember } from './storage.ts';
import './style.css';

// Phones don't need these, and phones are the ones on slow Wi-Fi.
const Screen = lazy(async () => ({ default: (await import('./Screen.tsx')).Screen }));
const Host = lazy(async () => ({ default: (await import('./Host.tsx')).Host }));
const Sounds = lazy(async () => ({ default: (await import('./Sounds.tsx')).Sounds }));
const SignIn = lazy(async () => ({ default: (await import('./Home.tsx')).SignIn }));

/** The secret this phone is known by in this game. It is what makes it the same team tomorrow. */
function phoneToken(code: string): string {
  const name = `team:${code}`;
  const kept = recall(name);
  if (kept) return kept;
  const token = randomId(24);
  remember(name, token);
  return token;
}

/** The key comes in the link the server prints. It is kept, and taken out of the address bar. */
function keyFromLink(): string | null {
  const key = new URLSearchParams(location.hash.slice(1)).get('key');
  if (!key) return recall('key');
  remember('key', key);
  history.replaceState(null, '', location.pathname);
  return key;
}

const codeInAddress = () => {
  const code = location.pathname.split('/')[2]?.toUpperCase() ?? '';
  return CODE.test(code) ? code : undefined;
};

function App() {
  const first = location.pathname.split('/')[1] ?? '';
  if (first === 'screen' || first === 'host') return <WithKey role={first} />;
  if (first === 'sounds') return <Sounds />;
  if (first === 'watch') return <AskForCode to="/screen/" title="Watch a game" />;
  const code = first.toUpperCase();
  if (!CODE.test(code)) return <AskForCode to="/" title="Join the quiz" wrong={first !== ''} />;
  const hello = (): ClientMessage => ({ t: 'hello', role: 'team', code, token: phoneToken(code) });
  return (
    <Connected hello={hello} sleeps>
      <Unless
        refused={(why) =>
          why === 'removed' ? (
            <Notice title="Your team was taken out of the game.">
              <button type="button" className="main" onClick={() => location.reload()}>
                Join again
              </button>
            </Notice>
          ) : why === 'asleep' ? (
            <Asleep />
          ) : (
            <AskForCode to="/" title="Join the quiz" wrong />
          )
        }
      >
        <Phone />
      </Unless>
    </Connected>
  );
}

/** The shared display and the remote: both run the game, so both hold the key. */
function WithKey({ role }: { role: 'screen' | 'host' }) {
  const [key, setKey] = useState(keyFromLink);
  const [wrong, setWrong] = useState(false);
  // Anyone may watch a game on a display. Starting one, or running it, takes the key.
  const mayWatch = role === 'screen' && codeInAddress() !== undefined;
  if (!key && !mayWatch) {
    return (
      <SignIn
        title={role === 'screen' ? 'Run a quiz' : 'Remote control'}
        wrong={wrong}
        onPassword={(typed) => {
          remember('key', typed);
          setKey(typed);
        }}
      />
    );
  }
  const hello = (): ClientMessage => {
    // Read each time: a new game puts its code in the address.
    const code = codeInAddress();
    return role === 'host'
      ? { t: 'hello', role, key: key ?? '', ...(code && { code }) }
      : { t: 'hello', role, ...(key && { key }), ...(code && { code }) };
  };
  const tryAgain = () => {
    forget('key');
    setWrong(true);
    setKey(null);
  };
  return (
    <Connected key={key} hello={hello}>
      <Unless
        refused={(why) =>
          why === 'asleep' ? (
            <Asleep />
          ) : why === 'no-game' ? (
            <Notice title="That game isn’t here any more.">
              <a className="button main" href={`/${role}`}>
                Start another
              </a>
            </Notice>
          ) : (
            <Notice
              title={
                why === 'wrong-key'
                  ? 'That isn’t the password.'
                  : 'Too many tries. Wait a minute, then try again.'
              }
            >
              <button type="button" className="main" onClick={tryAgain}>
                {mayWatch ? 'Just watch' : 'Try again'}
              </button>
            </Notice>
          )
        }
      >
        {role === 'screen' ? <Screen /> : <Host />}
      </Unless>
    </Connected>
  );
}

function Unless({
  refused,
  children,
}: {
  refused: (why: Refusal) => ReactNode;
  children: ReactNode;
}) {
  const { refused: why } = useGame();
  return why ? refused(why) : children;
}

const Notice = ({ title, children }: { title: string; children: ReactNode }) => (
  <main className="host">
    <div className="message">
      <h1>{title}</h1>
      {children}
    </div>
  </main>
);

const Asleep = () => (
  <Notice title="Nobody has played for hours, so this page went to sleep.">
    <button type="button" className="main" onClick={() => location.reload()}>
      Wake it up
    </button>
  </Notice>
);

function AskForCode({ to, title, wrong = false }: { to: string; title: string; wrong?: boolean }) {
  const [code, setCode] = useState('');
  const go = (event: FormEvent) => {
    event.preventDefault();
    location.assign(to + code);
  };
  return (
    <main className="phone">
      <form className="join" onSubmit={go}>
        <h1>{title}</h1>
        {wrong && <p role="alert">There’s no game with that code. Check the big screen.</p>}
        <label>
          The 4 letters on the big screen
          <input
            className="code"
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase().replaceAll(/[^A-Z]/g, ''))}
            maxLength={4}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
          />
        </label>
        <button type="submit" className="main" disabled={!CODE.test(code)}>
          Go
        </button>
        {to === '/' && (
          <a className="button quiet" href="/screen">
            Run a quiz
          </a>
        )}
      </form>
    </main>
  );
}

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Suspense>
        <App />
      </Suspense>
    </StrictMode>,
  );
}
