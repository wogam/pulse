// The admin panel's operations for one caller, shared by the web's Server Actions (actions/admin.ts) and the native
// app's /api/v1/admin routes. Each checks that the caller is an admin of a Google instance itself: a hidden button
// is not the check. Not a "use server" module, since these take the caller.
import { eq } from "drizzle-orm";
import { z } from "zod";
import { createInvite, deleteAccount, isAdmin, isOwnerEmail, resetPassword, revokeInvite, setRole, setSignupMode, signOutEverywhere, SIGNUP_MODES, type SignupMode } from "../admin";
import { COACH_MODES, setCoachAllowed, setCoachMode, type CoachMode } from "../coach/store";
import { DEFAULTS, maxFor, saveText } from "../coach/texts";
import { getConfig } from "../config";
import { getDb } from "../db";
import { user } from "../db/schema";
import type { ActionResult } from "../actions/journal";

/** Who is asking: the signed-in account's id and email. */
export type Caller = { userId: number; email: string };

const NOT_ADMIN = { ok: false as const, error: "Only an admin can do this." };
const UNKNOWN = { ok: false as const, error: "Unknown account." };
const DONE = { ok: true as const, data: undefined };
const Id = z.number().int().positive();

/** Whether the caller may use the admin panel: an admin, on a Google instance. */
export async function canAdmin(caller: Caller): Promise<boolean> {
  return getConfig().dataSource === "google" && (await isAdmin(getDb(), caller.userId));
}

/** Whether `id` is an account the panel may change: it exists and isn't an ADMIN_EMAILS owner (the environment's). */
async function changeable(id: number): Promise<boolean> {
  if (!Id.safeParse(id).success) return false;
  const [u] = await getDb().select({ email: user.email }).from(user).where(eq(user.id, id));
  return !!u && !isOwnerEmail(u.email);
}

export async function setSignupModeFor(caller: Caller, mode: unknown): Promise<ActionResult> {
  if (!(await canAdmin(caller))) return NOT_ADMIN;
  if (!SIGNUP_MODES.includes(mode as SignupMode)) return { ok: false, error: "Unknown sign-up mode." };
  await setSignupMode(getDb(), mode as SignupMode);
  return DONE;
}

/** Coach access for the server: off, everyone, or the accounts picked by an admin. */
export async function setCoachModeFor(caller: Caller, mode: unknown): Promise<ActionResult> {
  if (!(await canAdmin(caller))) return NOT_ADMIN;
  if (!COACH_MODES.includes(mode as CoachMode)) return { ok: false, error: "Unknown coach setting." };
  await setCoachMode(getDb(), mode as CoachMode);
  return DONE;
}

/** Picks an account for the coach (Coach = chosen accounts). Owners always have it, so they aren't changed here. */
export async function setCoachAllowedFor(caller: Caller, userId: number, allowed: unknown): Promise<ActionResult> {
  if (!(await canAdmin(caller))) return NOT_ADMIN;
  if (!(await changeable(userId))) return UNKNOWN;
  await setCoachAllowed(getDb(), userId, allowed === true);
  return DONE;
}

/** Saves a new version of one piece of the coach's wording; restore and reset save old or default text the same way. */
export async function saveCoachTextFor(caller: Caller, key: unknown, body: unknown): Promise<ActionResult> {
  if (!(await canAdmin(caller))) return NOT_ADMIN;
  if (typeof key !== "string" || !Object.hasOwn(DEFAULTS, key)) return { ok: false, error: "Unknown text." };
  const text = String(body ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) return { ok: false, error: "Write something, or reset to the default." };
  if (text.length > maxFor(key)) return { ok: false, error: `Keep it under ${maxFor(key)} characters.` };
  await saveText(getDb(), key, text, caller.userId);
  return DONE;
}

/** A new invite link's token, shown once; the link is `/signup?invite=<token>`. */
export async function createInviteFor(caller: Caller, label: unknown): Promise<ActionResult<string>> {
  if (!(await canAdmin(caller))) return NOT_ADMIN;
  return { ok: true, data: await createInvite(getDb(), caller.userId, String(label ?? "").trim().slice(0, 60) || null) };
}

export async function revokeInviteFor(caller: Caller, id: number): Promise<ActionResult> {
  if (!(await canAdmin(caller))) return NOT_ADMIN;
  if (!Id.safeParse(id).success) return { ok: false, error: "Unknown invite." };
  await revokeInvite(getDb(), id);
  return DONE;
}

export async function setRoleFor(caller: Caller, userId: number, role: unknown): Promise<ActionResult> {
  if (!(await canAdmin(caller))) return NOT_ADMIN;
  if ((role !== "user" && role !== "admin") || !(await changeable(userId))) return UNKNOWN;
  await setRole(getDb(), userId, role);
  return DONE;
}

/** Signs another account out on every device; returns how many sessions ended. Your own are managed from Settings. */
export async function signOutEverywhereFor(caller: Caller, userId: number): Promise<ActionResult<number>> {
  if (!(await canAdmin(caller))) return NOT_ADMIN;
  if (userId === caller.userId) return { ok: false, error: "Sign yourself out from Settings." };
  if (!(await changeable(userId))) return UNKNOWN;
  return { ok: true, data: await signOutEverywhere(getDb(), userId) };
}

/**
 * Sets a temporary password for another account and signs it out everywhere; returns the password, shown once.
 * Owners (ADMIN_EMAILS) only: whoever sets a password can sign in as that person and see their health data.
 */
export async function resetPasswordFor(caller: Caller, userId: number): Promise<ActionResult<string>> {
  if (!(await canAdmin(caller))) return NOT_ADMIN;
  if (!isOwnerEmail(caller.email)) return { ok: false, error: "Only an owner (ADMIN_EMAILS) can reset passwords." };
  if (userId === caller.userId) return { ok: false, error: "Change your own password from Settings." };
  if (!(await changeable(userId))) return UNKNOWN;
  return { ok: true, data: await resetPassword(getDb(), userId) };
}

/** Deletes another account and all its data. Your own goes from Settings; an admin is made a member first. */
export async function deleteAccountFor(caller: Caller, userId: number): Promise<ActionResult> {
  if (!(await canAdmin(caller))) return NOT_ADMIN;
  if (userId === caller.userId) return { ok: false, error: "Delete your own account from Settings." };
  if (!(await changeable(userId))) return UNKNOWN;
  if ((await deleteAccount(getDb(), userId)) === "admin") return { ok: false, error: "Remove admin from this account first." };
  return DONE;
}
