// Apple Health sync: the gap fill (Fitbit first), the import's Journal entries and Google forwarding, and the export's
// no-echo rule and etags, on a fresh database.
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../../db";
import {
  appleFill,
  appleSamples,
  appleSettings,
  appleValues,
  dailyMetrics,
  dailyValues,
  exercises,
  hrDays,
  intradayDirty,
  loggedEntries,
  oauthTokens,
  profile,
  sleepSegments,
  sleepSessions,
} from "../../db/schema";
import type { LogWriter } from "../../log";
import { readSamples } from "../../samples";
import { freshDb, PROFILE, TZ, USER } from "../../testing";
import { localMidnight } from "../../time";
import { exportApple } from "./export";
import { ingestApple, mealAt } from "./ingest";
import { decide, reconcileApple, reconcileDirty, sessionsOf } from "./reconcile";
import { appleSettingsOf, setAppleSettings } from "./settings";
import { scopeUrl } from "@/lib/log";

const h = vi.hoisted(() => ({ google: true }));
vi.mock("../../config", async (orig) => {
  const real = await orig<typeof import("../../config")>();
  return { ...real, getConfig: () => ({ ...real.getConfig(), dataSource: h.google ? ("google" as const) : ("demo" as const) }) };
});

const DAY = "2026-10-01";
const MID = localMidnight(DAY, TZ);
const NOW = MID + 2 * 86_400;
let db: Db;

beforeEach(async () => {
  h.google = true;
  db = await freshDb();
  await db.insert(profile).values({ userId: USER, ...PROFILE, updatedAt: 0 });
});

const ingest = (body: unknown, writer?: LogWriter | null) => ingestApple(USER, body, { db, now: NOW, writer });
const sample = (uuid: string, type: string, at: number, value: number, extra: object = {}) => ({ uuid, type, start: at, end: at, value, ...extra });

describe("daily gap fill", () => {
  it("fills an empty column, leaves Google's, and stands back once Google writes it", async () => {
    await db.insert(dailyMetrics).values({ userId: USER, day: DAY, rhrBpm: 52, source: "google" });
    const r = await ingest({ samples: [sample("a", "rhr", MID + 8 * 3600, 58), sample("b", "spo2", MID + 3 * 3600, 96.4)] });
    expect(r.ok).toBe(true);
    let [row] = await db.select().from(dailyMetrics).where(eq(dailyMetrics.day, DAY));
    expect(row.rhrBpm).toBe(52); // Fitbit's stays
    expect(row.spo2Pct).toBe(96.4);
    expect(row.appleFields).toEqual({ spo2Pct: 96.4 });

    // Google's sync now brings SpO2 for the day: the next reconcile leaves it and forgets Apple's claim.
    await db.update(dailyMetrics).set({ spo2Pct: 95 }).where(eq(dailyMetrics.day, DAY));
    expect(await reconcileApple(db, USER, TZ, [DAY])).toEqual([]);
    [row] = await db.select().from(dailyMetrics).where(eq(dailyMetrics.day, DAY));
    expect(row.spo2Pct).toBe(95);
    expect(row.appleFields).toBeNull();
  });

  it("creates the day when Fitbit has none, counts one step source, and clears on delete", async () => {
    const watch = { bundle: "com.apple.health.watch", device: "Watch" };
    const phone = { bundle: "com.apple.health.phone", device: "iPhone" };
    await ingest({
      samples: [
        { ...sample("s1", "steps", MID + 9 * 3600, 3000, watch), end: MID + 10 * 3600 },
        { ...sample("s2", "steps", MID + 9 * 3600, 2500, phone), end: MID + 10 * 3600 },
      ],
    });
    let [row] = await db.select().from(dailyMetrics).where(eq(dailyMetrics.day, DAY));
    expect(row).toMatchObject({ steps: 3000, source: "apple" });
    expect(await db.select().from(intradayDirty)).toContainEqual({ userId: USER, day: DAY });

    await ingest({ deleted: ["s1", "s2"] });
    [row] = await db.select().from(dailyMetrics).where(eq(dailyMetrics.day, DAY));
    expect(row.steps).toBeNull();
    expect(row.appleFields).toBeNull();
  });

  it("is idempotent", async () => {
    await ingest({ samples: [sample("a", "rhr", MID + 8 * 3600, 58)] });
    expect(await reconcileApple(db, USER, TZ, [DAY])).toEqual([]);
  });
});

describe("sleep", () => {
  const night = (prefix: string, bed: number) => [
    { uuid: `${prefix}1`, start: bed, end: bed + 3600, stage: "light" },
    { uuid: `${prefix}2`, start: bed + 3600, end: bed + 7200, stage: "deep" },
    { uuid: `${prefix}3`, start: bed + 7200, end: bed + 7500, stage: "awake" },
    { uuid: `${prefix}4`, start: bed + 7500, end: bed + 25_200, stage: "rem" },
  ];

  it("groups one device's samples into a session and splits at an hour's gap", () => {
    const xs = [
      { startTs: 0, endTs: 100, stage: "light" as const, bundle: "w", device: "w" },
      { startTs: 100, endTs: 200, stage: "deep" as const, bundle: "w", device: "w" },
      { startTs: 4000, endTs: 4100, stage: "light" as const, bundle: "w", device: "w" },
    ];
    expect(sessionsOf(xs).map((s) => [s.start, s.end])).toEqual([
      [0, 200],
      [4000, 4100],
    ]);
  });

  it("adds a staged night Fitbit missed, then gives way to a Google session", async () => {
    const bed = MID - 2 * 3600; // 22:00 the evening before
    await ingest({ sleep: night("n", bed) });
    const [s] = await db.select().from(sleepSessions);
    expect(s).toMatchObject({ id: `apple:${bed}`, day: DAY, isMain: true, stagesStatus: "SUCCEEDED", deepMin: 60, lightMin: 60, remMin: 295, awakeMin: 5, source: "apple" });
    expect(await db.select().from(sleepSegments)).toHaveLength(4);

    await db.insert(sleepSessions).values({ userId: USER, id: "g1", day: DAY, startTs: bed + 600, endTs: bed + 25_000, isMain: true, processed: true, source: "FITBIT" });
    expect(await reconcileApple(db, USER, TZ, [DAY])).toEqual([DAY]);
    expect((await db.select().from(sleepSessions)).map((x) => x.id)).toEqual(["g1"]);
    expect(await db.select().from(sleepSegments)).toHaveLength(0);
  });
});

describe("workouts", () => {
  it("skips one Fitbit already has and adds the rest", async () => {
    const run = MID + 7 * 3600;
    await db.insert(exercises).values({ userId: USER, id: "g", day: DAY, startTs: run + 60, endTs: run + 3500, type: "RUNNING", source: "google" });
    await ingest({
      workouts: [
        { uuid: "w1", start: run, end: run + 3600, type: "RUNNING" },
        { uuid: "w2", start: run + 10 * 3600, end: run + 11 * 3600, type: "YOGA", name: "Yoga", calories: 150 },
      ],
    });
    const rows = await db.select().from(exercises).where(eq(exercises.source, "apple"));
    expect(rows.map((r) => r.id)).toEqual(["apple:w2"]);
  });
});

describe("heart rate", () => {
  it("fills only 15-minute blocks with no Google sample and takes its fill back", async () => {
    const t = MID + 10 * 3600; // a block boundary in Asia/Kolkata too (+05:30)
    await db.insert(hrDays).values({ userId: USER, bucket: Math.floor(t / 86_400), offsets: [(t % 86_400) + 30], values: [70] });
    await ingest({ samples: [sample("h1", "hr", t + 120, 80), sample("h2", "hr", t + 1000, 90), sample("h3", "hr", t + 1010, 92)] });
    const hr = await readSamples(db, "hr", USER, MID, MID + 86_400);
    expect(hr).toEqual([
      { ts: t + 30, v: 70 },
      { ts: t + 960, v: 91 }, // one mean a minute, at the minute start; the first block is Google's
    ]);
    const [fill] = await db.select().from(appleFill).where(and(eq(appleFill.day, DAY), eq(appleFill.kind, "hr")));
    expect(fill.ts).toEqual([t + 960]);

    await ingest({ deleted: ["h2", "h3"] });
    expect(await readSamples(db, "hr", USER, MID, MID + 86_400)).toEqual([{ ts: t + 30, v: 70 }]);
  });
});

describe("Journal entries and Google forwarding", () => {
  const writer = () => ({ create: vi.fn(async () => "users/me/dataTypes/x/dataPoints/p1"), batchDelete: vi.fn(async () => {}), exists: vi.fn(async () => true) });

  it("keeps water and food as Apple entries, locally only by default", async () => {
    const w = writer();
    await ingest({ samples: [sample("w", "water", MID + 9 * 3600, 250)], food: [{ uuid: "f", start: MID + 13 * 3600, kcal: 600, protein: 30 }] }, w as never);
    const rows = await db.select().from(loggedEntries).orderBy(loggedEntries.ts);
    expect(rows.map((r) => [r.id, r.type, r.source, r.app, r.googleName])).toEqual([
      ["apple:w", "hydration-log", "apple", "APPLE_HEALTH", null],
      ["apple:f", "nutrition-log", "apple", "APPLE_HEALTH", null],
    ]);
    expect(rows[1].data).toMatchObject({ meal: "LUNCH", kcal: 600, protein: 30, carbs: null });
    expect(w.create).not.toHaveBeenCalled();
  });

  it("writes them to Google when turned on and the grant allows, and deletes there too", async () => {
    await db.insert(appleSettings).values({ userId: USER, forwardToGoogle: true });
    await db.insert(oauthTokens).values({ userId: USER, accessToken: "a", refreshToken: "r", expiresAt: NOW + 3600, scope: scopeUrl("hydration-log"), updatedAt: NOW });
    const w = writer();
    await ingest({ samples: [sample("w", "water", MID + 9 * 3600, 250), sample("kg", "weight", MID + 7 * 3600, 72.4)] }, w as never);
    expect(w.create).toHaveBeenCalledTimes(1); // water only: the grant has no weight scope
    const water = (await db.select().from(loggedEntries).where(eq(loggedEntries.id, "apple:w")))[0];
    expect(water.googleName).toBe("users/me/dataTypes/x/dataPoints/p1");

    await ingest({ deleted: ["w"] }, w as never);
    expect(w.batchDelete).toHaveBeenCalledWith("hydration-log", ["users/me/dataTypes/x/dataPoints/p1"]);
    expect(await db.select().from(loggedEntries).where(eq(loggedEntries.id, "apple:w"))).toHaveLength(0);
  });

  it("names meals by local time", () => {
    expect(mealAt(MID + 8 * 3600, TZ)).toBe("BREAKFAST");
    expect(mealAt(MID + 19 * 3600, TZ)).toBe("DINNER");
    expect(mealAt(MID + 23 * 3600, TZ)).toBe("SNACK");
  });

  it("refuses a batch over the limit", async () => {
    const r = await ingest({ deleted: Array.from({ length: 5001 }, (_, i) => `u${i}`) });
    expect(r).toEqual({ ok: false, error: "too_many" });
  });
});

describe("export", () => {
  it("sends Google's data only, and only days whose etag changed", async () => {
    const bed = MID - 2 * 3600;
    await db.insert(sleepSessions).values({ userId: USER, id: "g1", day: DAY, startTs: bed, endTs: bed + 25_000, isMain: true, processed: true, stagesStatus: "SUCCEEDED", source: "FITBIT" });
    await db.insert(sleepSegments).values({ userId: USER, sessionId: "g1", startTs: bed, endTs: bed + 25_000, stage: "light" });
    await db.insert(dailyMetrics).values({ userId: USER, day: DAY, rhrBpm: 52, source: "google" });
    // Apple's own data must not come back.
    await ingest({ samples: [sample("s", "spo2", MID + 3 * 3600, 97)], workouts: [{ uuid: "w", start: MID + 9 * 3600, end: MID + 10 * 3600, type: "YOGA" }] });

    const first = await exportApple(USER, { from: DAY, to: DAY }, { db, now: NOW });
    if (!first.ok) throw new Error(first.error);
    const kinds = first.data.days.map((d) => d.kind);
    expect(kinds.sort()).toEqual(["rhr", "sleep"]);
    expect(first.data.days.find((d) => d.kind === "sleep")!.items).toEqual([{ id: "g1", start: bed, end: bed + 25_000, segments: [{ start: bed, end: bed + 25_000, stage: "light" }] }]);
    expect(first.data.days.find((d) => d.kind === "rhr")!.items).toEqual([{ t: MID + 12 * 3600, value: 52 }]);

    const etags = Object.fromEntries(first.data.days.map((d) => [`${d.kind}:${d.day}`, d.etag]));
    const again = await exportApple(USER, { from: DAY, to: DAY, etags }, { db, now: NOW });
    expect(again.ok && again.data.days).toEqual([]);

    // Fitbit drops the night: the day comes back empty, so the app deletes what it wrote.
    await db.delete(sleepSessions).where(eq(sleepSessions.id, "g1"));
    const cleared = await exportApple(USER, { from: DAY, to: DAY, etags }, { db, now: NOW });
    expect(cleared.ok && cleared.data.days.map((d) => [d.kind, d.items])).toEqual([["sleep", []]]);
  });

  it("refuses a range over 31 days", async () => {
    expect(await exportApple(USER, { from: "2026-09-01", to: "2026-10-15" }, { db })).toEqual({ ok: false, error: "At most 31 days a request" });
  });
});

describe("new sample types", () => {
  it("stores them, and drops a type this server doesn't know instead of refusing the batch", async () => {
    const r = await ingest({
      samples: [
        sample("t", "wrist_temp", MID + 3 * 3600, 36.2),
        sample("m", "mindful", MID + 8 * 3600, 10),
        sample("bs", "bp_sys", MID + 9 * 3600, 121),
        sample("bd", "bp_dia", MID + 9 * 3600, 79),
        sample("x", "some_future_type", MID + 9 * 3600, 1),
      ],
    });
    expect(r.ok && r.data.accepted).toBe(4);
    expect((await db.select({ type: appleSamples.type }).from(appleSamples)).map((x) => x.type).sort()).toEqual(["bp_dia", "bp_sys", "mindful", "wrist_temp"]);
  });

  it("fills distance (one source, km) and glucose, then stands back once Google writes them", async () => {
    const watch = { bundle: "w", device: "Watch" };
    const phone = { bundle: "p", device: "iPhone" };
    await ingest({
      samples: [
        { ...sample("d1", "distance", MID + 9 * 3600, 3000, watch), end: MID + 10 * 3600 },
        { ...sample("d2", "distance", MID + 11 * 3600, 2000, watch), end: MID + 12 * 3600 },
        { ...sample("d3", "distance", MID + 9 * 3600, 4000, phone), end: MID + 10 * 3600 },
        sample("g1", "glucose", MID + 8 * 3600, 90),
        sample("g2", "glucose", MID + 13 * 3600, 110),
      ],
    });
    const values = async () => Object.fromEntries((await db.select().from(dailyValues).where(eq(dailyValues.day, DAY))).map((r) => [r.key, r.value]));
    expect(await values()).toEqual({ distance: 5, glucose: 100 });

    // Google's roll-up arrives; it marks nothing dirty, but the pipeline's reconcile still sees the overwrite.
    await db.update(dailyValues).set({ value: 6.2 }).where(and(eq(dailyValues.day, DAY), eq(dailyValues.key, "distance")));
    await reconcileDirty(db, USER, TZ);
    expect(await values()).toEqual({ distance: 6.2, glucose: 100 });
    expect((await db.select().from(appleValues)).map((r) => r.key)).toEqual(["glucose"]);

    await ingest({ deleted: ["g1", "g2"] });
    expect(await values()).toEqual({ distance: 6.2 });
  });
});

describe("preferred source", () => {
  it("decides each value", () => {
    // Fitbit first: fills only a gap.
    expect(decide({ current: null, apple: 5, preferApple: false })).toEqual({ write: 5, owned: 5, displaced: null });
    expect(decide({ current: 4, apple: 5, preferApple: false })).toEqual({});
    // Apple first: replaces Google's and keeps it aside.
    expect(decide({ current: 4, apple: 5, preferApple: true })).toEqual({ write: 5, owned: 5, displaced: 4 });
    // Google wrote again since: Apple's again, with Google's new value aside.
    expect(decide({ current: 3, owned: 5, displaced: 4, apple: 5, preferApple: true })).toEqual({ write: 5, owned: 5, displaced: 3 });
    // Back to Fitbit, or Apple's gone: Google's value returns.
    expect(decide({ current: 5, owned: 5, displaced: 4, apple: 5, preferApple: false })).toEqual({ write: 4 });
    expect(decide({ current: 5, owned: 5, displaced: 4, apple: null, preferApple: true })).toEqual({ write: 4 });
    expect(decide({ current: 5, owned: 5, displaced: null, apple: null, preferApple: false })).toEqual({ write: null });
    expect(decide({ current: 5, owned: 5, displaced: null, apple: 5, preferApple: false })).toEqual({ owned: 5, displaced: null });
  });

  it("puts Apple's value over Fitbit's when chosen, and gives it back", async () => {
    await db.insert(dailyMetrics).values({ userId: USER, day: DAY, rhrBpm: 52, source: "google" });
    await ingest({ samples: [sample("a", "rhr", MID + 8 * 3600, 58)] });
    const rhr = async () => (await db.select().from(dailyMetrics).where(eq(dailyMetrics.day, DAY)))[0];
    expect((await rhr()).rhrBpm).toBe(52);

    const set = await setAppleSettings(db, USER, { prefer: { rhr: "apple" } });
    expect(set).toEqual({ ok: true, data: { days: [DAY] } });
    expect(await rhr()).toMatchObject({ rhrBpm: 58, appleFields: { rhrBpm: 58 }, googleFields: { rhrBpm: 52 } });
    expect((await appleSettingsOf(db, USER, "google")).prefer).toMatchObject({ rhr: "apple", steps: "fitbit" });

    // Google's sync writes the column again: Apple's goes back on, with Google's new value aside.
    await db.update(dailyMetrics).set({ rhrBpm: 53 }).where(eq(dailyMetrics.day, DAY));
    await reconcileApple(db, USER, TZ, [DAY]);
    expect(await rhr()).toMatchObject({ rhrBpm: 58, googleFields: { rhrBpm: 53 } });

    await setAppleSettings(db, USER, { prefer: { rhr: "fitbit" } });
    expect(await rhr()).toMatchObject({ rhrBpm: 53, appleFields: null, googleFields: null });
  });

  it("puts Fitbit's distance back when Apple's samples go", async () => {
    await db.insert(dailyValues).values({ userId: USER, day: DAY, key: "distance", value: 6.2 });
    await setAppleSettings(db, USER, { prefer: { distance: "apple" } });
    await ingest({ samples: [{ ...sample("d", "distance", MID + 9 * 3600, 4100), end: MID + 10 * 3600 }] });
    const dist = async () => (await db.select().from(dailyValues).where(eq(dailyValues.day, DAY)))[0]?.value;
    expect(await dist()).toBe(4.1);
    await ingest({ deleted: ["d"] });
    expect(await dist()).toBe(6.2);
    expect(await db.select().from(appleValues)).toHaveLength(0);
  });

  it("refuses an unknown metric or an empty change, and keeps forwardToGoogle", async () => {
    expect((await setAppleSettings(db, USER, { prefer: { hrv: "apple" } })).ok).toBe(false);
    expect((await setAppleSettings(db, USER, {})).ok).toBe(false);
    await setAppleSettings(db, USER, { forwardToGoogle: true });
    await setAppleSettings(db, USER, { prefer: { steps: "apple" } });
    expect(await appleSettingsOf(db, USER, "google")).toMatchObject({ forwardToGoogle: true, prefer: { steps: "apple" } });
  });
});

describe("distance export", () => {
  it("sends Google's daily distance over the day, not Apple's fill", async () => {
    const next = "2026-10-02";
    await db.insert(dailyValues).values([
      { userId: USER, day: DAY, key: "distance", value: 6.25 },
      { userId: USER, day: next, key: "distance", value: 3 },
    ]);
    await db.insert(appleValues).values({ userId: USER, day: next, key: "distance", value: 3 });
    const r = await exportApple(USER, { from: DAY, to: next, kinds: ["distance"] }, { db, now: NOW });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.days.map((d) => [d.kind, d.day, d.items])).toEqual([["distance", DAY, [{ start: MID, end: localMidnight(next, TZ), value: 6250 }]]]);
  });
});
