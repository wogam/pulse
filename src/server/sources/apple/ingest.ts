// Apple Health → Pulse: one batch of HealthKit objects from the iPhone app (POST /api/v1/healthkit/import; the
// contract is pulse-swift's docs/healthkit-sync.md). Objects land in the apple_* tables as HealthKit holds them;
// reconcile.ts then fills what Fitbit lacks. Water, food, weight and body fat also become Journal › Log entries
// (source 'apple'), and with Settings' "Also save to Google Health" they are written to Google Health as well,
// through the log sheets' own writer, so the sync reads them back by name instead of importing them twice.
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { LogData, LogType, Meal } from "@/lib/log";
import { getConfig } from "../../config";
import { type Db, getDb } from "../../db";
import { appleSamples, appleSettings, appleSleep, appleWorkouts, loggedEntries, syncState } from "../../db/schema";
import { deleteEntry, logAccess, type LogWriter } from "../../log";
import { logWriter } from "../../logging";
import { getProfile } from "../../profile";
import { toDataPoint } from "../google/write";
import { localDay, wall } from "../../time";
import { daysOf, reconcileApple } from "./reconcile";

/** Items one request may carry, across every array. */
export const MAX_ITEMS = 5000;
export const IMPORT_KEY = "apple:import";
export const EXPORT_KEY = "apple:export";
/** Journal › Log entries from Apple Health say so (src/lib/log.ts appLabel). */
export const APPLE_APP = "APPLE_HEALTH";

/**
 * Sample types and units (docs/healthkit-sync.md): hr/rhr bpm, hrv_sdnn ms, resp /min, spo2 and body_fat %, steps,
 * active_kcal kcal, weight kg, vo2max ml/kg/min, water ml, height cm, distance m (walking and running), wrist_temp °C
 * (Apple's sleeping wrist temperature), mindful min (one session), bp_sys and bp_dia mmHg, glucose mg/dL.
 * The app sends only the types GET /api/v1/settings lists (`apple.importTypes`); a type this list lacks is dropped, so
 * a newer app never fails a whole batch on an older server.
 */
export const SAMPLE_TYPES = [
  "hr", "rhr", "hrv_sdnn", "resp", "spo2", "steps", "active_kcal", "weight", "body_fat", "vo2max", "water", "height",
  "distance", "wrist_temp", "mindful", "bp_sys", "bp_dia", "glucose",
] as const;
const KNOWN = new Set<string>(SAMPLE_TYPES);

const Ts = z.number().finite().min(946_684_800).max(4_102_444_800); // 2000–2100, unix seconds
const Str = z.string().min(1).max(200);
const Opt = Str.nullish();
const Input = z
  .object({
    samples: z.array(z.object({ uuid: Str, type: z.string().regex(/^[a-z0-9_]{1,40}$/), start: Ts, end: Ts, value: z.number().finite().min(0).max(100_000), bundle: Opt, device: Opt })).default([]),
    sleep: z.array(z.object({ uuid: Str, start: Ts, end: Ts, stage: z.enum(["awake", "light", "deep", "rem", "asleep"]), bundle: Opt, device: Opt })).default([]),
    workouts: z
      .array(
        z.object({
          uuid: Str,
          start: Ts,
          end: Ts,
          type: z.string().regex(/^[A-Z_]{2,40}$/),
          name: Opt,
          calories: z.number().finite().min(0).max(50_000).nullish(),
          distanceM: z.number().finite().min(0).max(1_000_000).nullish(),
          bundle: Opt,
        }),
      )
      .default([]),
    food: z
      .array(
        z.object({
          uuid: Str,
          start: Ts,
          kcal: z.number().finite().min(0).max(20_000),
          protein: z.number().finite().min(0).max(2000).nullish(),
          carbs: z.number().finite().min(0).max(2000).nullish(),
          fat: z.number().finite().min(0).max(2000).nullish(),
          name: Opt,
          bundle: Opt,
        }),
      )
      .default([]),
    deleted: z.array(Str).default([]),
  })
  .refine((b) => b.samples.length + b.sleep.length + b.workouts.length + b.food.length + b.deleted.length <= MAX_ITEMS, { message: "too_many" });
export type ImportBody = z.input<typeof Input>;

export type ImportResult = { ok: true; data: { accepted: number; deleted: number; days: string[] } } | { ok: false; error: string };

const CHUNK = 1000;
const sec = (s: number) => Math.floor(s);
const entryId = (uuid: string) => `apple:${uuid}`;

/** Breakfast before 10:30, lunch before 15:00, dinner from 17:30 to 21:30, otherwise a snack (local time). */
export function mealAt(ts: number, tz: string): Meal {
  const [h, m] = wall(ts, tz).time.split(":").map(Number);
  const t = h * 60 + m;
  return t >= 300 && t < 630 ? "BREAKFAST" : t >= 630 && t < 900 ? "LUNCH" : t >= 1050 && t < 1290 ? "DINNER" : "SNACK";
}

export async function ingestApple(userId: number, input: unknown, o: { db?: Db; now?: number; writer?: LogWriter | null } = {}): Promise<ImportResult> {
  const parsed = Input.safeParse(input ?? {});
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const b = { ...parsed.data, samples: parsed.data.samples.filter((s) => KNOWN.has(s.type)) };
  const db = o.db ?? getDb();
  const now = o.now ?? Math.floor(Date.now() / 1000);
  const p = await getProfile(db, userId);
  if (!p) return { ok: false, error: "Finish setting up your profile first" };
  const tz = p.timeZone;
  const days = new Set<string>();
  const touch = (start: number, end: number) => daysOf(start, end, tz).forEach((d) => days.add(d));

  // Deletions first, so a batch that deletes and re-adds an object (HealthKit edits are delete + add) keeps the add.
  if (b.deleted.length) {
    for (const t of [appleSamples, appleSleep, appleWorkouts] as const) {
      const gone = await db
        .delete(t)
        .where(and(eq(t.userId, userId), inArray(t.uuid, b.deleted)))
        .returning({ startTs: t.startTs, endTs: t.endTs });
      for (const r of gone) touch(r.startTs, r.endTs);
    }
  }

  const samples = b.samples.map((s) => ({ userId, uuid: s.uuid, type: s.type, startTs: sec(s.start), endTs: Math.max(sec(s.start), sec(s.end)), value: s.value, bundle: s.bundle ?? null, device: s.device ?? null }));
  const sleep = b.sleep.map((s) => ({ userId, uuid: s.uuid, startTs: sec(s.start), endTs: Math.max(sec(s.start), sec(s.end)), stage: s.stage, bundle: s.bundle ?? null, device: s.device ?? null }));
  const workouts = b.workouts.map((w) => ({
    userId,
    uuid: w.uuid,
    startTs: sec(w.start),
    endTs: Math.max(sec(w.start), sec(w.end)),
    type: w.type,
    name: w.name ?? null,
    calories: w.calories ?? null,
    distanceM: w.distanceM ?? null,
    bundle: w.bundle ?? null,
  }));
  for (let i = 0; i < samples.length; i += CHUNK) {
    const set = { type: sqlExcluded("type"), startTs: sqlExcluded("start_ts"), endTs: sqlExcluded("end_ts"), value: sqlExcluded("value"), bundle: sqlExcluded("bundle"), device: sqlExcluded("device") };
    await db.insert(appleSamples).values(samples.slice(i, i + CHUNK)).onConflictDoUpdate({ target: [appleSamples.userId, appleSamples.uuid], set });
  }
  for (let i = 0; i < sleep.length; i += CHUNK) {
    const set = { startTs: sqlExcluded("start_ts"), endTs: sqlExcluded("end_ts"), stage: sqlExcluded("stage"), bundle: sqlExcluded("bundle"), device: sqlExcluded("device") };
    await db.insert(appleSleep).values(sleep.slice(i, i + CHUNK)).onConflictDoUpdate({ target: [appleSleep.userId, appleSleep.uuid], set });
  }
  for (let i = 0; i < workouts.length; i += CHUNK) {
    const set = {
      startTs: sqlExcluded("start_ts"),
      endTs: sqlExcluded("end_ts"),
      type: sqlExcluded("type"),
      name: sqlExcluded("name"),
      calories: sqlExcluded("calories"),
      distanceM: sqlExcluded("distance_m"),
      bundle: sqlExcluded("bundle"),
    };
    await db.insert(appleWorkouts).values(workouts.slice(i, i + CHUNK)).onConflictDoUpdate({ target: [appleWorkouts.userId, appleWorkouts.uuid], set });
  }
  for (const s of [...samples, ...sleep, ...workouts]) touch(s.startTs, s.endTs);

  const logError = await syncLog(db, userId, tz, now, b, o.writer);
  const changed = await reconcileApple(db, userId, tz, days);
  const t = Math.floor(now);
  await db
    .insert(syncState)
    .values({ userId, type: IMPORT_KEY, lastAttemptAt: t, lastSuccessAt: t, lastError: logError })
    .onConflictDoUpdate({ target: [syncState.userId, syncState.type], set: { lastAttemptAt: t, lastSuccessAt: t, lastError: logError } });
  return { ok: true, data: { accepted: samples.length + sleep.length + workouts.length + b.food.length, deleted: b.deleted.length, days: changed } };
}

/** An upsert's incoming value for a column (names come from this file, never from input). */
const sqlExcluded = (col: string) => sql.raw(`excluded."${col}"`);

/**
 * Water, food, weight and body fat as Journal › Log entries, written to Google Health too when the user turned that
 * on and the grant allows it. Returns the first Google refusal, for the sync row (the entries stay local).
 */
async function syncLog(db: Db, userId: number, tz: string, now: number, b: z.output<typeof Input>, writerArg?: LogWriter | null): Promise<string | null> {
  const entries: { id: string; type: LogType; ts: number; data: LogData[keyof LogData] }[] = [];
  for (const s of b.samples) {
    const ts = sec(s.start);
    if (s.type === "water") entries.push({ id: entryId(s.uuid), type: "hydration-log", ts, data: { ml: Math.round(s.value) } });
    if (s.type === "weight") entries.push({ id: entryId(s.uuid), type: "weight", ts, data: { kg: Math.round(s.value * 100) / 100 } });
    if (s.type === "body_fat") entries.push({ id: entryId(s.uuid), type: "body-fat", ts, data: { pct: Math.round(s.value * 10) / 10 } });
  }
  for (const f of b.food) {
    const ts = sec(f.start);
    const g = (v: number | null | undefined) => (v == null ? null : Math.round(v * 10) / 10);
    entries.push({ id: entryId(f.uuid), type: "nutrition-log", ts, data: { name: f.name ?? null, meal: mealAt(ts, tz), kcal: Math.round(f.kcal), protein: g(f.protein), carbs: g(f.carbs), fat: g(f.fat) } });
  }

  const [prefs] = await db.select().from(appleSettings).where(eq(appleSettings.userId, userId));
  const google = getConfig().dataSource === "google";
  const forward = google && !!prefs?.forwardToGoogle;
  const access = forward ? await logAccess(db, userId, "google") : null;
  let writer: LogWriter | null | undefined = forward ? writerArg : null;
  if (forward && writer === undefined) writer = logWriter(userId, tz);
  let error: string | null = null;

  const deleted = b.deleted.map(entryId);
  if (deleted.length) {
    const held = await db.select({ id: loggedEntries.id }).from(loggedEntries).where(and(eq(loggedEntries.userId, userId), inArray(loggedEntries.id, deleted)));
    for (const { id } of held) {
      const r = await deleteEntry(db, userId, id, writer ?? null);
      if (!r.ok) error ??= `[apple] log delete: ${r.reason}`;
    }
  }

  if (!entries.length) return error;
  const held = new Set(
    (await db.select({ id: loggedEntries.id }).from(loggedEntries).where(and(eq(loggedEntries.userId, userId), inArray(loggedEntries.id, entries.map((e) => e.id))))).map((r) => r.id),
  );
  for (const e of entries) {
    if (held.has(e.id)) continue; // HealthKit never edits an object in place: a change is a delete and a new UUID
    let googleName: string | null = null;
    if (writer && access?.[e.type] === "ok") {
      try {
        googleName = await writer.create(e.type, toDataPoint(e.type, e.data, e.ts, tz));
      } catch (err) {
        // One refusal stops the forwarding for this batch; the entries are still kept here.
        error ??= `[apple] google write: ${(err as { message?: string }).message ?? "failed"}`;
        writer = null;
      }
    }
    await db
      .insert(loggedEntries)
      .values({ userId, id: e.id, type: e.type, ts: e.ts, day: localDay(e.ts, tz), data: e.data, googleName, source: "apple", app: APPLE_APP, createdAt: now })
      .onConflictDoNothing();
  }
  return error;
}
