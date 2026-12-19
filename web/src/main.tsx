import { type FormEvent, lazy, StrictMode, Suspense, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CODE, type ClientMessage } from '../../game/protocol.ts';
import { randomId } from './connection.ts';
import { Connected, useGame } from './game.tsx';
import { Phone } from './Phone.tsx';
import { forget, recall, remember } from './storage.ts';
import './style.css';

// Phones don't need these two, and phones are the ones on slow Wi-Fi.
const Screen = lazy(async () => ({ default: (await import('./Screen.tsx')).Screen }));
const Host = lazy(async () => ({ default: (await import('./Host.tsx')).Host }));
const AskForKey = lazy(async () => ({ default: (await import('./Host.tsx')).AskForKey }));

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

function App() {
  const [, first = '', second = ''] = location.pathname.split('/');
  if (first === 'host') return <HostPage code={second.toUpperCase()} />;
  if (first === 'screen') {
    const code = second.toUpperCase();
    if (!CODE.test(code)) return <AskForCode to="/screen/" title="Big screen" />;
    return (
      <Connected hello={() => ({ t: 'hello', role: 'screen', code })}>
        <NoSuchGame to="/screen/" title="Big screen">
          <Screen />
        </NoSuchGame>
      </Connected>
    );
  }
  const code = first.toUpperCase();
  if (!CODE.test(code)) return <AskForCode to="/" title="Join the quiz" wrong={first !== ''} />;
  return (
    <Connected hello={() => ({ t: 'hello', role: 'team', code, token: phoneToken(code) })}>
      <NoSuchGame to="/" title="Join the quiz">
        <Phone />
      </NoSuchGame>
    </Connected>
  );
}

function HostPage({ code }: { code: string }) {
  const [key, setKey] = useState(keyFromLink);
  const [wrong, setWrong] = useState(false);
  if (!key) {
    return (
      <AskForKey
        wrong={wrong}
        onKey={(typed) => {
          remember('key', typed);
          setKey(typed);
        }}
      />
    );
  }
  const hello = (): ClientMessage => {
    // Read each time: a new game puts its code in the address.
    const now = location.pathname.split('/')[2]?.toUpperCase() ?? code;
    return { t: 'hello', role: 'host', key, ...(CODE.test(now) && { code: now }) };
  };
  return (
    <Connected key={key} hello={hello}>
      <Refused
        onWrongKey={() => {
          forget('key');
          setWrong(true);
          setKey(null);
        }}
      >
        <Host />
      </Refused>
    </Connected>
  );
}

function Refused({ onWrongKey, children }: { onWrongKey: () => void; children: React.ReactNode }) {
  const { refused } = useGame();
  if (!refused) return children;
  const text = {
    'no-game': 'That game isn’t here any more.',
    'wrong-key': 'That isn’t the key.',
    'too-many-tries': 'Too many tries. Wait a minute, then try again.',
  }[refused];
  return (
    <main className="host">
      <div className="message">
        <h1>{text}</h1>
        {refused === 'no-game' ? (
          <a className="button main" href="/host">
            Start another
          </a>
        ) : (
          <button type="button" className="main" onClick={onWrongKey}>
            Try again
          </button>
        )}
      </div>
    </main>
  );
}

function NoSuchGame(props: { to: string; title: string; children: React.ReactNode }) {
  const { refused } = useGame();
  return refused ? <AskForCode to={props.to} title={props.title} wrong /> : props.children;
}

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
