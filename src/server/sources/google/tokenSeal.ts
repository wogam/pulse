// How Google's tokens are kept in oauth_tokens. On a server they are stored as Google issued them (the database is
// the server's to protect). The iOS app's on-device engine swaps this file for src/local/shims/tokenSeal.ts, which
// encrypts them under the secret the app keeps in the Keychain, because its database file sits in the phone's
// backups.

/** The value to store for a token. */
export function sealToken(token: string): string {
  return token;
}

/** The token from a stored value, or null when it can't be read (sealed under a secret that is gone). */
export function openToken(stored: string): string | null {
  return stored;
}

/** Whether a stored value still has to be sealed (a row written before sealing existed). */
export function needsSealing(_stored: string): boolean {
  return false;
}
