"use server";
// The admin panel's actions (/admin): the signed-in caller, then the shared operation in writes/admin.ts (which checks
// that the caller is an admin of a Google instance itself), then the pages to refresh.
import { revalidatePath } from "next/cache";
import { currentUser, SIGNED_OUT } from "../auth";
import type { CoachMode } from "../coach/store";
import type { SignupMode } from "../admin";
import {
  createInviteFor,
  deleteAccountFor,
  resetPasswordFor,
  revokeInviteFor,
  saveCoachTextFor,
  setCoachAllowedFor,
  setCoachModeFor,
  setRoleFor,
  setSignupModeFor,
  signOutEverywhereFor,
  type Caller,
} from "../writes/admin";
import type { ActionResult } from "./journal";

/** Runs `op` as the signed-in account, then refreshes `path` when it worked. */
async function as<T>(op: (me: Caller) => Promise<ActionResult<T>>, path: string, type?: "layout"): Promise<ActionResult<T>> {
  const me = await currentUser();
  if (!me) return SIGNED_OUT;
  const r = await op(me);
  if (r.ok) revalidatePath(path, type);
  return r;
}

export async function setSignupModeAction(mode: SignupMode): Promise<ActionResult> {
  return as((me) => setSignupModeFor(me, mode), "/admin");
}

/** Coach access for the server: off, everyone, or the accounts picked below. */
export async function setCoachModeAction(mode: CoachMode): Promise<ActionResult> {
  return as((me) => setCoachModeFor(me, mode), "/", "layout"); // the round P button follows access on every screen
}

/** Picks an account for the coach (Coach = chosen accounts). Owners always have it, so they aren't changed here. */
export async function setCoachAllowedAction(userId: number, allowed: boolean): Promise<ActionResult> {
  return as((me) => setCoachAllowedFor(me, userId, allowed), "/admin");
}

/**
 * Saves a new version of one piece of the coach's wording (instructions, a tool or a parameter description). Restore
 * and reset save the old or default text as a new version, so the history only ever grows.
 */
export async function saveCoachTextAction(key: string, body: string): Promise<ActionResult> {
  return as((me) => saveCoachTextFor(me, key, body), "/admin/coach");
}

/** A new invite link's token, shown once; the page builds `/signup?invite=<token>` from it. */
export async function createInviteAction(label: string): Promise<ActionResult<string>> {
  return as((me) => createInviteFor(me, label), "/admin");
}

export async function revokeInviteAction(id: number): Promise<ActionResult> {
  return as((me) => revokeInviteFor(me, id), "/admin");
}

export async function setRoleAction(userId: number, role: "user" | "admin"): Promise<ActionResult> {
  return as((me) => setRoleFor(me, userId, role), "/admin");
}

/** Signs another account out on every device. Your own sessions are managed from Settings. */
export async function signOutEverywhereAction(userId: number): Promise<ActionResult<number>> {
  return as((me) => signOutEverywhereFor(me, userId), "/admin/people");
}

/** Sets a temporary password for another account (owners only) and signs it out everywhere; returns it, shown once. */
export async function resetPasswordAction(userId: number): Promise<ActionResult<string>> {
  return as((me) => resetPasswordFor(me, userId), "/admin/people");
}

/** Deletes another account and all its data. Your own goes from Settings; an admin is made a member first. */
export async function deleteAccountAction(userId: number): Promise<ActionResult> {
  return as((me) => deleteAccountFor(me, userId), "/admin");
}
