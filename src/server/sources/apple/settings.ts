// Settings › Apple Health as the native app shows it (GET /api/v1/settings `apple`, PUT /api/v1/settings/apple).
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../db";
import { appleSettings, syncState } from "../../db/schema";
import { getProfile } from "../../profile";
import { EXPORT_KINDS } from "./export";
import { EXPORT_KEY, IMPORT_KEY, SAMPLE_TYPES } from "./ingest";
import { type Prefer, PREFERABLE, reconcileAll } from "./reconcile";

export type AppleSettingsVM = {
  available: boolean;
  forwardToGoogle: boolean;
  /** Each preferable metric's source (reconcile.ts PREFERABLE); Fitbit unless the user chose Apple Health. */
  prefer: Record<string, "apple" | "fitbit">;
  /** The sample types /import takes and the kinds /export sends: the app sends and asks for only these. */
  importTypes: string[];
  exportKinds: string[];
  importedAt: number | null;
  exportedAt: number | null;
  error: string | null;
};

/** Times are epoch ms, as the other sync rows. `available` is false on a demo server, which refuses the routes. */
export async function appleSettingsOf(db: Db, userId: number, mode: "demo" | "google"): Promise<AppleSettingsVM> {
  const [[prefs], rows] = await Promise.all([
    db.select().from(appleSettings).where(eq(appleSettings.userId, userId)),
    db.select().from(syncState).where(and(eq(syncState.userId, userId), inArray(syncState.type, [IMPORT_KEY, EXPORT_KEY]))),
  ]);
  const at = (key: string) => rows.find((r) => r.type === key)?.lastSuccessAt ?? null;
  const ms = (s: number | null) => (s == null ? null : s * 1000);
  const chosen = (prefs?.prefer ?? {}) as Prefer;
  return {
    available: mode === "google",
    forwardToGoogle: prefs?.forwardToGoogle ?? false,
    prefer: Object.fromEntries(Object.keys(PREFERABLE).map((m) => [m, chosen[m as keyof Prefer] === "apple" ? "apple" : "fitbit"])),
    importTypes: [...SAMPLE_TYPES],
    exportKinds: [...EXPORT_KINDS],
    importedAt: ms(at(IMPORT_KEY)),
    exportedAt: ms(at(EXPORT_KEY)),
    error: rows.find((r) => r.lastError)?.lastError ?? null,
  };
}

const Source = z.enum(["apple", "fitbit"]);
const Input = z
  .object({
    forwardToGoogle: z.boolean().optional(),
    prefer: z.partialRecord(z.enum(Object.keys(PREFERABLE) as [keyof typeof PREFERABLE, ...(keyof typeof PREFERABLE)[]]), Source).optional(),
  })
  .refine((b) => b.forwardToGoogle !== undefined || b.prefer !== undefined, { message: "Nothing to change" });

/**
 * Saves the switches given. A changed preferred source reconciles every day Apple's data touches, so the change
 * shows at once. Returns the days that changed (for a rescore).
 */
export async function setAppleSettings(db: Db, userId: number, body: unknown): Promise<{ ok: true; data: { days: string[] } } | { ok: false; error: string }> {
  const r = Input.safeParse(body ?? {});
  if (!r.success) return { ok: false, error: r.error.issues[0].message };
  const [held] = await db.select().from(appleSettings).where(eq(appleSettings.userId, userId));
  const was = (held?.prefer ?? {}) as Prefer;
  const prefer: Prefer = { ...was, ...r.data.prefer };
  // Only Apple choices are kept: Fitbit is the default.
  for (const k of Object.keys(prefer) as (keyof Prefer)[]) if (prefer[k] !== "apple") delete prefer[k];
  const row = { forwardToGoogle: r.data.forwardToGoogle ?? held?.forwardToGoogle ?? false, prefer };
  await db.insert(appleSettings).values({ userId, ...row }).onConflictDoUpdate({ target: appleSettings.userId, set: row });
  const key = (p: Prefer) => JSON.stringify(Object.keys(p).sort());
  if (key(prefer) === key(was)) return { ok: true, data: { days: [] } };
  const p = await getProfile(db, userId);
  return { ok: true, data: { days: p ? await reconcileAll(db, userId, p.timeZone) : [] } };
}
