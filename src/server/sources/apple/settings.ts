// Settings › Apple Health as the native app shows it (GET /api/v1/settings `apple`).
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../../db";
import { appleSettings, syncState } from "../../db/schema";
import { EXPORT_KEY, IMPORT_KEY } from "./ingest";

export type AppleSettingsVM = { available: boolean; forwardToGoogle: boolean; importedAt: number | null; exportedAt: number | null; error: string | null };

/** Times are epoch ms, as the other sync rows. `available` is false on a demo server, which refuses the routes. */
export async function appleSettingsOf(db: Db, userId: number, mode: "demo" | "google"): Promise<AppleSettingsVM> {
  const [[prefs], rows] = await Promise.all([
    db.select().from(appleSettings).where(eq(appleSettings.userId, userId)),
    db.select().from(syncState).where(and(eq(syncState.userId, userId), inArray(syncState.type, [IMPORT_KEY, EXPORT_KEY]))),
  ]);
  const at = (key: string) => rows.find((r) => r.type === key)?.lastSuccessAt ?? null;
  const ms = (s: number | null) => (s == null ? null : s * 1000);
  return {
    available: mode === "google",
    forwardToGoogle: prefs?.forwardToGoogle ?? false,
    importedAt: ms(at(IMPORT_KEY)),
    exportedAt: ms(at(EXPORT_KEY)),
    error: rows.find((r) => r.lastError)?.lastError ?? null,
  };
}
