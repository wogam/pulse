// auth.ts for the on-device engine: one person, no sign-in. Every request is the phone's own user, picked at boot
// (../engine.ts): the demo user in demo mode, or the local owner when the data comes from Google.
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db";
import { user } from "../../server/db/schema";

export const MIN_PASSWORD = 10;
export const MAX_PASSWORD = 128;
export const USERNAME_RE = /^[a-z0-9_.]{3,30}$/;
export const INVITE_HEADER = "x-pulse-invite";
export { DEMO_EMAIL, DEMO_PASSWORD } from "../../server/demo";

export type SessionUser = { userId: number; email: string; name: string; username: string | null; image: string | null };
export type Auth = never;

const g = globalThis as typeof globalThis & { __pulseLocalUser?: number };

/** The phone's user, set once the database is open. */
export function setLocalUser(userId: number) {
  g.__pulseLocalUser = userId;
}

async function localUser(): Promise<SessionUser | null> {
  const id = g.__pulseLocalUser;
  if (id === undefined) return null;
  const [u] = await getDb().select().from(user).where(eq(user.id, id));
  return u ? { userId: u.id, email: u.email, name: u.name, username: u.username ?? null, image: u.image ?? null } : null;
}

export const currentUser = localUser;
export const requestUser = (_req: Request) => localUser();

export function getAuth(): never {
  throw new Error("Accounts aren’t used on this device");
}

export const SIGNED_OUT = { ok: false as const, error: "Signed out. Sign in again." };
