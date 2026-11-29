// Settings writes for one user: the profile (as JSON, for the native app; the web form posts FormData to
// actions/profile.ts) and disconnecting Google. Not a "use server" module, since these take a user id.
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "../actions/journal";
import { getConfig } from "../config";
import { getDb } from "../db";
import { syncState } from "../db/schema";
import { ProfileInput, saveProfile } from "../profile";
import { revokeGrant } from "../sources/google/oauth";
import { requestSync } from "../worker";

export type ProfileResult = ActionResult | { ok: false; error: string; fields: Partial<Record<keyof ProfileInput, string>> };

/** Saves the profile; a scoring input that changed marks every day for recompute and runs the worker now. */
export async function saveProfileFor(userId: number, input: unknown): Promise<ProfileResult> {
  const r = ProfileInput.safeParse(input);
  if (!r.success) {
    const fields: Partial<Record<keyof ProfileInput, string>> = {};
    for (const i of r.error.issues) fields[i.path[0] as keyof ProfileInput] ??= i.path[0] === "birthDate" && i.code !== "custom" ? "Enter your birth date" : i.message;
    return { ok: false, error: Object.values(fields)[0] ?? "Check the profile", fields };
  }
  if (await saveProfile(getDb(), userId, r.data)) requestSync({ userId, force: true });
  revalidatePath("/", "layout");
  return { ok: true, data: undefined };
}

/** Revokes every permission at Google and forgets the grant; the user's stored health data stays on this server. */
export async function disconnectGoogleFor(userId: number): Promise<ActionResult> {
  if (!getConfig().google) return { ok: false, error: "Google is not enabled" };
  const db = getDb();
  try {
    await revokeGrant(db, userId);
  } catch {
    return { ok: false, error: "Couldn’t reach Google to remove access. Try again." };
  }
  // The old grant's sync errors (revoked, not linked) no longer describe anything.
  await db.update(syncState).set({ lastError: null }).where(eq(syncState.userId, userId));
  revalidatePath("/", "layout");
  return { ok: true, data: undefined };
}
