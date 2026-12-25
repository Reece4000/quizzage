// Whether the quiz master signs in here with Google or with a password, and whether they have.
// Phones that play never ask.
import type { SignInStatus } from '../../game/protocol.ts';
import { forget } from './storage.ts';

async function ask(): Promise<SignInStatus> {
  for (;;) {
    try {
      const response = await fetch('/auth/status');
      if (response.ok) {
        const status = (await response.json()) as SignInStatus;
        // A password from before is of no more use, so it needn't lie around.
        if (status.google) forget('key');
        return status;
      }
    } catch {
      // The server may be starting again, in the middle of a game.
    }
    await new Promise((done) => void setTimeout(done, 1000));
  }
}

let asked: Promise<SignInStatus> | undefined;

/** Asked once each time a page is loaded. */
export const signInStatus = () => (asked ??= ask());

/** False when it didn't work: only the server can take away the cookie that Google sign-in left. */
export async function signOut(): Promise<boolean> {
  forget('key');
  const { google } = await signInStatus();
  if (!google) return true;
  try {
    return (await fetch('/auth/logout', { method: 'POST' })).ok;
  } catch {
    return false;
  }
}
