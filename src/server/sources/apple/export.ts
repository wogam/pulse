// Pulse → Apple Health: the server's Google data for each local day, for the iPhone app to write into HealthKit
// (POST /api/v1/healthkit/export; the contract is pulse-swift's docs/healthkit-sync.md). Only Google's rows and
// Pulse's own Journal entries go out, never what came from Apple Health, so nothing comes back as a copy. Each
// (kind, day) carries an etag; the app sends the ones it holds and gets back only the days that changed.
import { createHash } from "node:crypto";
import { and, between, eq, gte, inArray, lt, ne } from "drizzle-orm";
import { z } from "zod";
import { type Db, getDb } from "../../db";
import { appleFill, appleValues, dailyMetrics, dailyValues, exercises, loggedEntries, sleepSegments, sleepSessions, syncState } from "../../db/schema";
import { getProfile } from "../../profile";
import { readSamples } from "../../samples";
import { addDays, daysBetween, localDay, localMidnight } from "../../time";
import { BLOCK_S } from "./reconcile";
import { EXPORT_KEY } from "./ingest";

export const EXPORT_KINDS = ["hr", "steps", "rhr", "resp", "spo2", "vo2max", "distance", "sleep", "workouts", "water", "food", "weight", "bodyFat"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];
/** Longest range one request covers, in days. */
export const MAX_DAYS = 31;

const Day = z.iso.date();
const Input = z.object({
  from: Day,
  to: Day,
  kinds: z.array(z.enum(EXPORT_KINDS)).min(1).optional(),
  etags: z.record(z.string().max(80), z.string().max(64)).default({}),
});
export type ExportBody = z.input<typeof Input>;
export type ExportDay = { kind: ExportKind; day: string; etag: string; items: unknown[] };
export type ExportResult = { ok: true; data: { tz: string; days: ExportDay[] } } | { ok: false; error: string };

/** A day's content hash: 16 hex digits, so the app's sync version (its first 12) fits an Int. */
export const etagOf = (items: unknown[]) => createHash("sha256").update(JSON.stringify(items)).digest("hex").slice(0, 16);

const DAILY_COLUMN = { rhr: "rhrBpm", resp: "respBpm", spo2: "spo2Pct", vo2max: "vo2maxDaily" } as const;
const LOG_KIND = { water: "hydration-log", food: "nutrition-log", weight: "weight", bodyFat: "body-fat" } as const;

export async function exportApple(userId: number, input: unknown, o: { db?: Db; now?: number } = {}): Promise<ExportResult> {
  const parsed = Input.safeParse(input ?? {});
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { from, to, etags } = parsed.data;
  const kinds = new Set(parsed.data.kinds ?? EXPORT_KINDS);
  const span = daysBetween(from, to);
  if (span < 0) return { ok: false, error: "from is after to" };
  if (span >= MAX_DAYS) return { ok: false, error: `At most ${MAX_DAYS} days a request` };
  const db = o.db ?? getDb();
  const p = await getProfile(db, userId);
  if (!p) return { ok: false, error: "Finish setting up your profile first" };
  const tz = p.timeZone;
  const days = Array.from({ length: span + 1 }, (_, i) => addDays(from, i));
  const lo = localMidnight(from, tz);
  const hi = localMidnight(addDays(to, 1), tz);

  const out = new Map<string, unknown[]>(); // "kind:day" → items
  const put = (kind: ExportKind, day: string, item: unknown) => {
    const k = `${kind}:${day}`;
    out.set(k, [...(out.get(k) ?? []), item]);
  };

  // Heart rate and steps, without the instants Apple's gap fill wrote.
  if (kinds.has("hr") || kinds.has("steps")) {
    const fills = await db
      .select({ kind: appleFill.kind, ts: appleFill.ts })
      .from(appleFill)
      .where(and(eq(appleFill.userId, userId), between(appleFill.day, from, to)));
    const apple = { hr: new Set<number>(), steps: new Set<number>() };
    for (const f of fills) for (const t of f.ts) apple[f.kind].add(t);
    if (kinds.has("hr")) {
      const minutes = new Map<number, { s: number; n: number }>();
      for (const x of await readSamples(db, "hr", userId, lo, hi)) {
        if (apple.hr.has(x.ts)) continue;
        const m = Math.floor(x.ts / 60) * 60;
        const a = minutes.get(m) ?? { s: 0, n: 0 };
        minutes.set(m, { s: a.s + x.v, n: a.n + 1 });
      }
      for (const [t, a] of [...minutes].sort((x, z) => x[0] - z[0])) put("hr", localDay(t, tz), { t, bpm: Math.round(a.s / a.n) });
    }
    if (kinds.has("steps")) {
      const blocks = new Map<number, number>();
      for (const x of await readSamples(db, "steps", userId, lo, hi)) {
        if (apple.steps.has(x.ts) || x.v <= 0) continue;
        const b = Math.floor(x.ts / BLOCK_S) * BLOCK_S;
        blocks.set(b, (blocks.get(b) ?? 0) + x.v);
      }
      for (const [start, count] of [...blocks].sort((x, z) => x[0] - z[0])) put("steps", localDay(start, tz), { start, end: start + BLOCK_S, count });
    }
  }

  // Daily values Google measured (a column Apple filled is Apple's, already in HealthKit).
  const dailyKinds = (Object.keys(DAILY_COLUMN) as (keyof typeof DAILY_COLUMN)[]).filter((k) => kinds.has(k));
  if (dailyKinds.length) {
    const rows = await db.select().from(dailyMetrics).where(and(eq(dailyMetrics.userId, userId), between(dailyMetrics.day, from, to)));
    for (const r of rows.sort((a, z) => (a.day < z.day ? -1 : 1))) {
      for (const k of dailyKinds) {
        const col = DAILY_COLUMN[k];
        const v = r[col];
        if (v == null || (r.appleFields && col in r.appleFields)) continue;
        put(k, r.day, { t: localMidnight(r.day, tz) + 12 * 3600, value: v });
      }
    }
  }

  // Distance: Google keeps only a daily total, so it goes as one sample over the local day (up to now, for today).
  if (kinds.has("distance")) {
    const rows = await db
      .select()
      .from(dailyValues)
      .where(and(eq(dailyValues.userId, userId), eq(dailyValues.key, "distance"), between(dailyValues.day, from, to)));
    const apple = new Map(
      (await db.select().from(appleValues).where(and(eq(appleValues.userId, userId), eq(appleValues.key, "distance"), between(appleValues.day, from, to)))).map((r) => [r.day, r.value]),
    );
    const now = Math.floor(o.now ?? Date.now() / 1000);
    for (const r of rows.sort((a, z) => (a.day < z.day ? -1 : 1))) {
      if (r.value <= 0 || apple.get(r.day) === r.value) continue; // Apple's own fill is already in HealthKit
      const start = localMidnight(r.day, tz);
      const end = Math.min(localMidnight(addDays(r.day, 1), tz), Math.floor(now / 900) * 900);
      if (end > start) put("distance", r.day, { start, end, value: Math.round(r.value * 1000) });
    }
  }

  if (kinds.has("sleep")) {
    const sessions = await db
      .select()
      .from(sleepSessions)
      .where(and(eq(sleepSessions.userId, userId), ne(sleepSessions.source, "apple"), between(sleepSessions.day, from, to)))
      .orderBy(sleepSessions.startTs);
    const segs = sessions.length
      ? await db
          .select()
          .from(sleepSegments)
          .where(and(eq(sleepSegments.userId, userId), inArray(sleepSegments.sessionId, sessions.map((s) => s.id))))
          .orderBy(sleepSegments.startTs)
      : [];
    for (const s of sessions) {
      const segments = segs.filter((x) => x.sessionId === s.id).map((x) => ({ start: x.startTs, end: x.endTs, stage: x.stage }));
      put("sleep", s.day, { id: s.id, start: s.startTs, end: s.endTs, segments });
    }
  }

  if (kinds.has("workouts")) {
    const rows = await db
      .select()
      .from(exercises)
      .where(and(eq(exercises.userId, userId), ne(exercises.source, "apple"), between(exercises.day, from, to)))
      .orderBy(exercises.startTs, exercises.id);
    for (const e of rows) put("workouts", e.day, { id: e.id, start: e.startTs, end: e.endTs, type: e.type, name: e.name, calories: e.calories, distanceM: e.distanceM });
  }

  const logKinds = (Object.keys(LOG_KIND) as (keyof typeof LOG_KIND)[]).filter((k) => kinds.has(k));
  if (logKinds.length) {
    const rows = await db
      .select()
      .from(loggedEntries)
      .where(
        and(
          eq(loggedEntries.userId, userId),
          ne(loggedEntries.source, "apple"),
          inArray(loggedEntries.type, logKinds.map((k) => LOG_KIND[k])),
          gte(loggedEntries.ts, lo),
          lt(loggedEntries.ts, hi),
        ),
      )
      .orderBy(loggedEntries.ts, loggedEntries.id);
    for (const r of rows) {
      const d = r.data as Record<string, unknown>;
      if (r.type === "hydration-log") put("water", r.day, { id: r.id, t: r.ts, ml: d.ml });
      if (r.type === "weight") put("weight", r.day, { id: r.id, t: r.ts, kg: d.kg });
      if (r.type === "body-fat") put("bodyFat", r.day, { id: r.id, t: r.ts, pct: d.pct });
      if (r.type === "nutrition-log") put("food", r.day, { id: r.id, t: r.ts, kcal: d.kcal, protein: d.protein ?? null, carbs: d.carbs ?? null, fat: d.fat ?? null, name: d.name ?? null });
    }
  }

  const result: ExportDay[] = [];
  for (const kind of EXPORT_KINDS) {
    if (!kinds.has(kind)) continue;
    for (const day of days) {
      const items = out.get(`${kind}:${day}`) ?? [];
      const etag = etagOf(items);
      const known = etags[`${kind}:${day}`];
      // A day never seen and still empty needs nothing written; one seen before and now empty must be cleared.
      if (known === etag || (known === undefined && !items.length)) continue;
      result.push({ kind, day, etag, items });
    }
  }
  const t = Math.floor(o.now ?? Date.now() / 1000);
  await db
    .insert(syncState)
    .values({ userId, type: EXPORT_KEY, lastAttemptAt: t, lastSuccessAt: t, lastError: null })
    .onConflictDoUpdate({ target: [syncState.userId, syncState.type], set: { lastAttemptAt: t, lastSuccessAt: t, lastError: null } });
  return { ok: true, data: { tz, days: result } };
}
