// Apple Health's gap fill. The iPhone app uploads HealthKit objects as they are (apple_samples, apple_sleep,
// apple_workouts); this copies into the canonical tables only what Fitbit has nothing for, as source 'apple':
//   - a daily metric column that is empty (daily_metrics.apple_fields remembers which, and the value written)
//   - a night no Google session overlaps, and a workout no Google exercise overlaps by half
//   - heart rate and steps in 15-minute blocks with no Google sample (apple_fill remembers the instants written)
//   - distance and glucose in daily_values when Google has no value for the day (apple_values remembers them)
// Google wins, unless the user made Apple Health the preferred source for a daily metric (apple_settings.prefer,
// PREFERABLE below): then Apple's value replaces Google's, which is kept aside and put back when Apple's goes or the
// preference returns to Fitbit. Sleep, workouts and intraday heart rate and steps always put Fitbit first.
// Google's sync overwrites a filled value or a block's samples, and the next reconcile of that day sees it.
// Deterministic and idempotent: a run over unchanged data writes nothing.
//
// HRV is never filled (HealthKit's SDNN is not Fitbit's RMSSD, and mixing them would move Recovery's baselines),
// nor wrist temperature (another baseline). Mindful minutes and blood pressure have no place in Pulse's tables yet.
// All of them stay in apple_samples only.
import { and, eq, gte, inArray, lt, ne, or, sql } from "drizzle-orm";
import { type Db, rows } from "../../db";
import {
  appleFill,
  appleSamples,
  appleSettings,
  appleSleep,
  appleValues,
  appleWorkouts,
  dailyMetrics,
  dailyValues,
  exercises,
  intradayDirty,
  sleepSegments,
  sleepSessions,
} from "../../db/schema";
import { editSamples, readSamples, type SampleTable } from "../../samples";
import { addDays, localDay, localMidnight } from "../../time";

const HOUR = 3600;
const DAY = 86_400;
/** Heart rate and steps are filled per block: a block with any Google sample is Google's. */
export const BLOCK_S = 900;
/** Sleep samples from one device closer than this belong to one session. */
const SESSION_GAP_S = HOUR;
/** Respiration and SpO2 are night values: a reading from 6 pm the evening before to noon counts for the day. */
const NIGHT_BEFORE_S = 6 * HOUR;
const NIGHT_AFTER_S = 12 * HOUR;

/** daily_metrics columns Apple may fill, and the apple_samples type each comes from. */
export const DAILY_FILL = {
  rhrBpm: "rhr",
  respBpm: "resp",
  spo2Pct: "spo2",
  steps: "steps",
  weightKg: "weight",
  bodyFatPct: "body_fat",
  vo2maxDaily: "vo2max",
} as const;
type FillColumn = keyof typeof DAILY_FILL;

/** daily_values keys Apple may fill (Google's daily roll-ups), and the apple_samples type each comes from. */
export const VALUE_FILL = { distance: "distance", glucose: "glucose" } as const;
type FillKey = keyof typeof VALUE_FILL;

/** Metrics the user can prefer Apple Health for, and the column or daily_values key each one is. */
export const PREFERABLE = {
  steps: { column: "steps" },
  distance: { key: "distance" },
  rhr: { column: "rhrBpm" },
  resp: { column: "respBpm" },
  spo2: { column: "spo2Pct" },
  vo2max: { column: "vo2maxDaily" },
  weight: { column: "weightKg" },
  bodyFat: { column: "bodyFatPct" },
  glucose: { key: "glucose" },
} as const satisfies Record<string, { column: FillColumn } | { key: FillKey }>;
export type Preferable = keyof typeof PREFERABLE;
export type Prefer = Partial<Record<Preferable, "apple" | "fitbit">>;

/** The columns and keys whose preferred source is Apple Health. */
function appleFirst(prefer: Prefer): Set<string> {
  const out = new Set<string>();
  for (const [m, src] of Object.entries(prefer)) {
    const p = PREFERABLE[m as Preferable];
    if (src === "apple" && p) out.add("column" in p ? p.column : p.key);
  }
  return out;
}

/**
 * One filled value's next state. `current` is what the table holds, `owned` what Apple wrote there last (undefined:
 * not Apple's), `displaced` Google's value that Apple's replaced, `apple` Apple's value for the day now.
 * Returns the value to write (undefined: leave it) and the new `owned` and `displaced`.
 */
export function decide(x: { current: number | null; owned?: number; displaced?: number | null; apple: number | null; preferApple: boolean }): {
  write?: number | null;
  owned?: number;
  displaced?: number | null;
} {
  let { owned, displaced } = x;
  // Google wrote since: its value now, and nothing of Apple's to put back.
  if (owned !== undefined && x.current !== owned) [owned, displaced] = [undefined, undefined];
  const { current, apple } = x;
  if (owned === undefined) {
    if (apple === null) return {};
    if (current === null) return { write: apple, owned: apple, displaced: null };
    if (x.preferApple && apple !== current) return { write: apple, owned: apple, displaced: current };
    return {};
  }
  const back = displaced ?? null;
  if (apple === null) return { write: back };
  if (!x.preferApple && back !== null) return { write: back };
  if (apple !== current) return { write: apple, owned: apple, displaced };
  return { owned, displaced };
}

type Sample = typeof appleSamples.$inferSelect;
const r2 = (x: number) => Math.round(x * 100) / 100;
const sourceKey = (s: { bundle: string | null; device?: string | null }) => `${s.bundle ?? ""}|${s.device ?? ""}`;

/** The local days an Apple object can change: its start and end days, and the day a night reading counts for. */
export function daysOf(start: number, end: number, tz: string): string[] {
  return [...new Set([localDay(start, tz), localDay(Math.max(start, end - 1), tz), localDay(start + NIGHT_BEFORE_S, tz)])];
}

/**
 * Reconciles each of `days` and marks the ones that changed dirty for the recompute. Returns those days.
 */
export async function reconcileApple(db: Db, userId: number, tz: string, days: Iterable<string>): Promise<string[]> {
  const changed: string[] = [];
  const [prefs] = await db.select({ prefer: appleSettings.prefer }).from(appleSettings).where(eq(appleSettings.userId, userId));
  const first = appleFirst(prefs?.prefer ?? {});
  for (const day of [...new Set(days)].sort()) {
    const lo = localMidnight(day, tz);
    const hi = localMidnight(addDays(day, 1), tz);
    // Daily values feed no score, so they never make the day dirty.
    await fillValues(db, userId, day, lo, hi, first);
    const c = [
      await fillDaily(db, userId, day, lo, hi, first),
      await fillSleep(db, userId, day, lo, hi),
      await fillExercises(db, userId, day, lo, hi),
      await fillSamples(db, userId, day, lo, hi, "hr"),
      await fillSamples(db, userId, day, lo, hi, "steps"),
    ];
    if (c.some(Boolean)) changed.push(day);
  }
  if (changed.length) await db.insert(intradayDirty).values(changed.map((day) => ({ userId, day }))).onConflictDoNothing();
  return changed;
}

/**
 * After a Google pull: reconciles the days the pull marked dirty, for a user with any Apple data (no one else pays
 * a query more than the check). Google may have overwritten a filled column or replaced a window's heart rate.
 */
export async function reconcileDirty(db: Db, userId: number, tz: string): Promise<string[]> {
  const has = await rows<{ v: boolean }>(
    db,
    sql`select (exists (select 1 from apple_samples where user_id = ${userId})
      or exists (select 1 from apple_sleep where user_id = ${userId})
      or exists (select 1 from apple_workouts where user_id = ${userId})) as v`,
  );
  if (!has[0]?.v) return [];
  const dirty = await db.select({ day: intradayDirty.day }).from(intradayDirty).where(eq(intradayDirty.userId, userId));
  // Google's daily roll-ups mark nothing dirty: a value of Apple's they overwrote shows as a mismatch.
  const overwritten = await rows<{ day: string }>(
    db,
    sql`select av.day::text as day from apple_values av join daily_values dv on dv.user_id = av.user_id and dv.day = av.day::text and dv.key = av.key
      where av.user_id = ${userId} and dv.value <> av.value`,
  );
  return reconcileApple(db, userId, tz, [...dirty.map((d) => d.day), ...overwritten.map((d) => d.day)]);
}

/**
 * Every day Apple's data could fill or has filled, reconciled: after the preferred sources change. Returns the days
 * that changed (marked dirty for the recompute).
 */
export async function reconcileAll(db: Db, userId: number, tz: string): Promise<string[]> {
  const types = [...Object.values(DAILY_FILL), ...Object.values(VALUE_FILL)];
  const hours = await rows<{ h: number }>(
    db,
    sql`select distinct (start_ts / 3600)::bigint as h from apple_samples where user_id = ${userId} and type in (${sql.join(types.map((t) => sql`${t}`), sql`, `)})`,
  );
  const days = new Set<string>();
  for (const { h } of hours) for (const d of daysOf(Number(h) * HOUR, Number(h) * HOUR + HOUR, tz)) days.add(d);
  const filled = await db.select({ day: dailyMetrics.day }).from(dailyMetrics).where(and(eq(dailyMetrics.userId, userId), sql`${dailyMetrics.appleFields} is not null`));
  for (const r of filled) days.add(r.day);
  for (const r of await db.select({ day: appleValues.day }).from(appleValues).where(eq(appleValues.userId, userId))) days.add(r.day);
  return reconcileApple(db, userId, tz, days);
}

// --- Daily metrics --------------------------------------------------------------------------------

/** The day's samples of `type` from the source with the most of them: an iPhone and a Watch both count steps. */
function oneSource(samples: Sample[]): Sample[] {
  const bySource = new Map<string, Sample[]>();
  for (const s of samples) bySource.set(sourceKey(s), [...(bySource.get(sourceKey(s)) ?? []), s]);
  let best: Sample[] = [];
  let bestSum = -1;
  for (const [, xs] of [...bySource].sort((a, z) => (a[0] < z[0] ? -1 : 1))) {
    const sum = xs.reduce((a, s) => a + s.value, 0);
    if (sum > bestSum) [best, bestSum] = [xs, sum];
  }
  return best;
}

/** Apple's value for each fillable daily_values key on the day, or null. Distance in km, as Google's. */
export function appleValuesOf(samples: Sample[], lo: number, hi: number): Record<FillKey, number | null> {
  const of = (type: string) => samples.filter((s) => s.type === type && s.startTs >= lo && s.startTs < hi);
  const dist = oneSource(of("distance"));
  const glucose = of("glucose");
  return {
    distance: dist.length ? r2(dist.reduce((a, s) => a + s.value, 0) / 1000) : null,
    glucose: glucose.length ? r2(glucose.reduce((a, s) => a + s.value, 0) / glucose.length) : null,
  };
}

/** Apple's value for each fillable column on the day, or null. */
export function appleDaily(samples: Sample[], lo: number, hi: number): Record<FillColumn, number | null> {
  const of = (type: string, from = lo, to = hi) => samples.filter((s) => s.type === type && s.startTs >= from && s.startTs < to);
  const mean = (xs: Sample[]) => (xs.length ? r2(xs.reduce((a, s) => a + s.value, 0) / xs.length) : null);
  const latest = (xs: Sample[]) => (xs.length ? r2(xs.reduce((a, s) => (s.startTs >= a.startTs ? s : a)).value) : null);
  const steps = oneSource(of("steps"));
  return {
    rhrBpm: mean(of("rhr")),
    respBpm: mean(of("resp", lo - NIGHT_BEFORE_S, lo + NIGHT_AFTER_S)),
    spo2Pct: mean(of("spo2", lo - NIGHT_BEFORE_S, lo + NIGHT_AFTER_S)),
    steps: steps.length ? Math.round(steps.reduce((a, s) => a + s.value, 0)) : null,
    weightKg: latest(of("weight")),
    bodyFatPct: latest(of("body_fat")),
    vo2maxDaily: latest(of("vo2max")),
  };
}

async function fillValues(db: Db, userId: number, day: string, lo: number, hi: number, first: Set<string>): Promise<void> {
  const samples = await db
    .select()
    .from(appleSamples)
    .where(and(eq(appleSamples.userId, userId), inArray(appleSamples.type, Object.values(VALUE_FILL)), gte(appleSamples.startTs, lo), lt(appleSamples.startTs, hi)));
  const held = await db.select().from(appleValues).where(and(eq(appleValues.userId, userId), eq(appleValues.day, day)));
  if (!samples.length && !held.length) return;
  const apple = appleValuesOf(samples, lo, hi);
  const current = new Map(
    (await db.select().from(dailyValues).where(and(eq(dailyValues.userId, userId), eq(dailyValues.day, day), inArray(dailyValues.key, Object.keys(VALUE_FILL))))).map((r) => [
      r.key,
      r.value,
    ]),
  );
  for (const key of Object.keys(VALUE_FILL) as FillKey[]) {
    const mine = held.find((h) => h.key === key);
    const d = decide({ current: current.get(key) ?? null, owned: mine?.value, displaced: mine?.google, apple: apple[key], preferApple: first.has(key) });
    const at = and(eq(dailyValues.userId, userId), eq(dailyValues.day, day), eq(dailyValues.key, key));
    if (d.write === null) await db.delete(dailyValues).where(at);
    else if (d.write !== undefined) {
      await db.insert(dailyValues).values({ userId, day, key, value: d.write }).onConflictDoUpdate({ target: [dailyValues.userId, dailyValues.day, dailyValues.key], set: { value: d.write } });
    }
    const mineAt = and(eq(appleValues.userId, userId), eq(appleValues.day, day), eq(appleValues.key, key));
    if (d.owned === undefined) {
      if (mine) await db.delete(appleValues).where(mineAt);
    } else if (!mine || mine.value !== d.owned || (mine.google ?? null) !== (d.displaced ?? null)) {
      const row = { value: d.owned, google: d.displaced ?? null };
      await db.insert(appleValues).values({ userId, day, key, ...row }).onConflictDoUpdate({ target: [appleValues.userId, appleValues.day, appleValues.key], set: row });
    }
  }
}

async function fillDaily(db: Db, userId: number, day: string, lo: number, hi: number, first: Set<string>): Promise<boolean> {
  const samples = await db
    .select()
    .from(appleSamples)
    .where(
      and(
        eq(appleSamples.userId, userId),
        inArray(appleSamples.type, Object.values(DAILY_FILL)),
        gte(appleSamples.startTs, lo - NIGHT_BEFORE_S),
        lt(appleSamples.startTs, Math.max(hi, lo + NIGHT_AFTER_S)),
      ),
    );
  const apple = appleDaily(samples, lo, hi);
  const [row] = await db.select().from(dailyMetrics).where(and(eq(dailyMetrics.userId, userId), eq(dailyMetrics.day, day)));
  const owned: Record<string, number> = {};
  const displaced: Record<string, number> = {};
  const patch: Partial<Record<FillColumn, number | null>> = {};
  for (const col of Object.keys(DAILY_FILL) as FillColumn[]) {
    const d = decide({
      current: (row?.[col] ?? null) as number | null,
      owned: row?.appleFields?.[col],
      displaced: row?.googleFields?.[col],
      apple: apple[col],
      preferApple: first.has(col),
    });
    if (d.write !== undefined) patch[col] = d.write;
    if (d.owned !== undefined) owned[col] = d.owned;
    if (d.displaced != null) displaced[col] = d.displaced;
  }
  const fields = Object.keys(owned).length ? owned : null;
  const google = Object.keys(displaced).length ? displaced : null;
  const same = (a: Record<string, number> | null, b: Record<string, number> | null | undefined) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b ?? null));
  if (!Object.keys(patch).length && same(fields, row?.appleFields) && same(google, row?.googleFields)) return false;
  if (row) {
    await db
      .update(dailyMetrics)
      .set({ ...patch, appleFields: fields, googleFields: google })
      .where(and(eq(dailyMetrics.userId, userId), eq(dailyMetrics.day, day)));
  } else {
    await db.insert(dailyMetrics).values({ userId, day, ...patch, appleFields: fields, googleFields: google, source: "apple" });
  }
  return Object.keys(patch).length > 0;
}

const sortKeys = (o: Record<string, number> | null) => (o ? Object.fromEntries(Object.entries(o).sort()) : null);

// --- Sleep ----------------------------------------------------------------------------------------

type SleepRow = typeof appleSleep.$inferSelect;
type Stage = "awake" | "light" | "deep" | "rem";
export type AppleSession = { start: number; end: number; segments: { start: number; end: number; stage: SleepRow["stage"] }[] };

/** One device's sleep samples as sessions: sorted, overlaps trimmed, split where a gap reaches SESSION_GAP_S. */
export function sessionsOf(samples: Pick<SleepRow, "startTs" | "endTs" | "stage" | "bundle" | "device">[]): AppleSession[] {
  const byDevice = new Map<string, typeof samples>();
  for (const s of samples) if (s.endTs > s.startTs) byDevice.set(sourceKey(s), [...(byDevice.get(sourceKey(s)) ?? []), s]);
  const out: AppleSession[] = [];
  for (const [, xs] of [...byDevice].sort((a, z) => (a[0] < z[0] ? -1 : 1))) {
    xs.sort((a, z) => a.startTs - z.startTs || a.endTs - z.endTs);
    let cur: AppleSession | null = null;
    for (const s of xs) {
      if (cur && s.startTs - cur.end < SESSION_GAP_S) {
        const start = Math.max(s.startTs, cur.end);
        if (s.endTs > start) cur.segments.push({ start, end: s.endTs, stage: s.stage });
        cur.end = Math.max(cur.end, s.endTs);
      } else {
        if (cur) out.push(cur);
        cur = { start: s.startTs, end: s.endTs, segments: [{ start: s.startTs, end: s.endTs, stage: s.stage }] };
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

const staged = (s: AppleSession) => s.segments.some((x) => x.stage === "light" || x.stage === "deep" || x.stage === "rem");
const asleepS = (s: AppleSession) => s.segments.reduce((a, x) => a + (x.stage === "awake" ? 0 : x.end - x.start), 0);
const overlaps = (a: { start: number; end: number }, b: { startTs: number; endTs: number }) => a.start < b.endTs && b.startTs < a.end;

async function fillSleep(db: Db, userId: number, day: string, lo: number, hi: number): Promise<boolean> {
  const samples = await db
    .select()
    .from(appleSleep)
    .where(and(eq(appleSleep.userId, userId), gte(appleSleep.startTs, lo - DAY - NIGHT_AFTER_S), lt(appleSleep.startTs, hi)));
  const candidates = sessionsOf(samples).filter((s) => s.end > lo && s.end <= hi);
  const google = candidates.length
    ? await db
        .select({ startTs: sleepSessions.startTs, endTs: sleepSessions.endTs, day: sleepSessions.day, isMain: sleepSessions.isMain })
        .from(sleepSessions)
        .where(and(eq(sleepSessions.userId, userId), ne(sleepSessions.source, "apple"), lt(sleepSessions.startTs, hi), gte(sleepSessions.endTs, lo - DAY)))
    : [];
  // Best first: staged (a Watch) over unstaged (an iPhone's schedule), then longer; overlapping ones lose.
  const kept: AppleSession[] = [];
  for (const s of [...candidates].sort((a, z) => Number(staged(z)) - Number(staged(a)) || asleepS(z) - asleepS(a) || a.start - z.start)) {
    if (google.some((g) => overlaps(s, g))) continue;
    if (kept.some((k) => s.start < k.end && k.start < s.end)) continue;
    kept.push(s);
  }
  const googleMain = google.some((g) => g.day === day && g.isMain);
  const main = googleMain ? null : kept.reduce<AppleSession | null>((a, s) => (!a || asleepS(s) > asleepS(a) ? s : a), null);

  const desired = kept
    .sort((a, z) => a.start - z.start)
    .map((s) => {
      const isStaged = staged(s);
      const mins = (pred: (st: SleepRow["stage"]) => boolean) => Math.round(s.segments.reduce((a, x) => a + (pred(x.stage) ? x.end - x.start : 0), 0) / 60);
      const id = `apple:${s.start}`;
      return {
        session: {
          id,
          day,
          startTs: s.start,
          endTs: s.end,
          isMain: s === main,
          processed: true,
          stagesStatus: isStaged ? "SUCCEEDED" : null,
          asleepMin: mins((st) => st !== "awake"),
          awakeMin: mins((st) => st === "awake"),
          deepMin: isStaged ? mins((st) => st === "deep") : null,
          lightMin: isStaged ? mins((st) => st === "light" || st === "asleep") : null,
          remMin: isStaged ? mins((st) => st === "rem") : null,
          source: "apple",
        },
        segments: isStaged
          ? s.segments.map((x) => ({ sessionId: id, startTs: x.start, endTs: x.end, stage: (x.stage === "asleep" ? "light" : x.stage) as Stage }))
          : [],
      };
    });

  const ids = desired.map((d) => d.session.id);
  const mine = and(eq(sleepSessions.userId, userId), eq(sleepSessions.source, "apple"), ids.length ? or(eq(sleepSessions.day, day), inArray(sleepSessions.id, ids)) : eq(sleepSessions.day, day));
  const held = await db.select().from(sleepSessions).where(mine);
  const heldSegs = held.length
    ? await db
        .select({ sessionId: sleepSegments.sessionId, startTs: sleepSegments.startTs, endTs: sleepSegments.endTs, stage: sleepSegments.stage })
        .from(sleepSegments)
        .where(and(eq(sleepSegments.userId, userId), inArray(sleepSegments.sessionId, held.map((h) => h.id))))
        .orderBy(sleepSegments.sessionId, sleepSegments.startTs)
    : [];
  const key = (ss: { id: string }[], segs: { sessionId: string; startTs: number; endTs: number; stage: string }[]) =>
    JSON.stringify([
      [...ss].map((s) => JSON.stringify(Object.fromEntries(Object.entries(s).filter(([k]) => k !== "userId").sort()))).sort(),
      segs.map((x) => [x.sessionId, x.startTs, x.endTs, x.stage]).sort(),
    ]);
  if (key(held, heldSegs) === key(desired.map((d) => d.session), desired.flatMap((d) => d.segments))) return false;
  if (held.length) await db.delete(sleepSessions).where(and(eq(sleepSessions.userId, userId), inArray(sleepSessions.id, held.map((h) => h.id))));
  if (desired.length) {
    await db.insert(sleepSessions).values(desired.map((d) => ({ userId, ...d.session })));
    const segs = desired.flatMap((d) => d.segments).map((x) => ({ userId, ...x }));
    if (segs.length) await db.insert(sleepSegments).values(segs);
  }
  return true;
}

// --- Exercises ------------------------------------------------------------------------------------

async function fillExercises(db: Db, userId: number, day: string, lo: number, hi: number): Promise<boolean> {
  const workouts = await db
    .select()
    .from(appleWorkouts)
    .where(and(eq(appleWorkouts.userId, userId), gte(appleWorkouts.startTs, lo), lt(appleWorkouts.startTs, hi)));
  const google = workouts.length
    ? await db
        .select({ startTs: exercises.startTs, endTs: exercises.endTs })
        .from(exercises)
        .where(and(eq(exercises.userId, userId), ne(exercises.source, "apple"), lt(exercises.startTs, hi + DAY), gte(exercises.endTs, lo - DAY)))
    : [];
  const sameWorkout = (w: { startTs: number; endTs: number }, g: { startTs: number; endTs: number }) => {
    const overlap = Math.min(w.endTs, g.endTs) - Math.max(w.startTs, g.startTs);
    const shorter = Math.min(w.endTs - w.startTs, g.endTs - g.startTs);
    return overlap > 0 && overlap >= shorter / 2;
  };
  const desired = workouts
    .filter((w) => w.endTs > w.startTs && !google.some((g) => sameWorkout(w, g)))
    .sort((a, z) => a.startTs - z.startTs || (a.uuid < z.uuid ? -1 : 1))
    .map((w) => ({ id: `apple:${w.uuid}`, day, startTs: w.startTs, endTs: w.endTs, type: w.type, name: w.name, calories: w.calories, distanceM: w.distanceM, source: "apple" }));
  const ids = desired.map((d) => d.id);
  const held = await db
    .select()
    .from(exercises)
    .where(and(eq(exercises.userId, userId), eq(exercises.source, "apple"), ids.length ? or(eq(exercises.day, day), inArray(exercises.id, ids)) : eq(exercises.day, day)));
  const key = (xs: Record<string, unknown>[]) =>
    JSON.stringify(xs.map((x) => JSON.stringify(Object.fromEntries(Object.entries(x).filter(([k]) => k !== "userId").sort()))).sort());
  if (key(held) === key(desired)) return false;
  if (held.length) await db.delete(exercises).where(and(eq(exercises.userId, userId), inArray(exercises.id, held.map((h) => h.id))));
  if (desired.length) await db.insert(exercises).values(desired.map((d) => ({ userId, ...d })));
  return true;
}

// --- Heart rate and steps -------------------------------------------------------------------------

/** Apple's heart rate as one mean a minute, at the minute's start (compactHr keeps those instants). */
export function hrMinutes(samples: Pick<Sample, "startTs" | "value">[], lo: number, hi: number): Map<number, number> {
  const acc = new Map<number, { s: number; n: number }>();
  for (const x of samples) {
    if (x.startTs < lo || x.startTs >= hi) continue;
    const m = Math.floor(x.startTs / 60) * 60;
    const a = acc.get(m) ?? { s: 0, n: 0 };
    acc.set(m, { s: a.s + x.value, n: a.n + 1 });
  }
  return new Map([...acc].map(([m, a]) => [m, Math.round(a.s / a.n)]));
}

/** Apple's steps per minute from the day's one source, each interval spread evenly over its minutes. */
export function stepMinutes(samples: Sample[], lo: number, hi: number): Map<number, number> {
  const acc = new Map<number, number>();
  for (const x of oneSource(samples)) {
    const first = Math.floor(x.startTs / 60) * 60;
    const last = Math.max(first, Math.ceil(x.endTs / 60) * 60 - 60);
    const n = (last - first) / 60 + 1;
    for (let m = first; m <= last; m += 60) if (m >= lo && m < hi) acc.set(m, (acc.get(m) ?? 0) + x.value / n);
  }
  return new Map([...acc].map(([m, v]) => [m, Math.round(v)] as [number, number]).filter(([, v]) => v > 0));
}

async function fillSamples(db: Db, userId: number, day: string, lo: number, hi: number, kind: SampleTable): Promise<boolean> {
  const samples = await db
    .select()
    .from(appleSamples)
    .where(and(eq(appleSamples.userId, userId), eq(appleSamples.type, kind), gte(appleSamples.startTs, lo - HOUR), lt(appleSamples.startTs, hi)));
  const [prevRow] = await db.select({ ts: appleFill.ts }).from(appleFill).where(and(eq(appleFill.userId, userId), eq(appleFill.day, day), eq(appleFill.kind, kind)));
  const prev = new Set(prevRow?.ts ?? []);
  if (!samples.length && !prev.size) return false;

  const apple = kind === "hr" ? hrMinutes(samples, lo, hi) : stepMinutes(samples, lo, hi);
  const stored = await readSamples(db, kind, userId, lo, hi);
  const covered = new Set(stored.filter((s) => !prev.has(s.ts)).map((s) => Math.floor(s.ts / BLOCK_S)));
  const want = new Map([...apple].filter(([ts]) => !covered.has(Math.floor(ts / BLOCK_S))));
  const present = new Set(stored.map((s) => s.ts));
  const remove = [...prev].filter((ts) => !want.has(ts) && present.has(ts));
  const changed = await editSamples(db, kind, userId, remove, want);

  const ts = [...want.keys()].sort((a, z) => a - z);
  if (JSON.stringify(ts) !== JSON.stringify([...prev].sort((a, z) => a - z))) {
    const at = and(eq(appleFill.userId, userId), eq(appleFill.day, day), eq(appleFill.kind, kind));
    if (ts.length) await db.insert(appleFill).values({ userId, day, kind, ts }).onConflictDoUpdate({ target: [appleFill.userId, appleFill.day, appleFill.kind], set: { ts } });
    else await db.delete(appleFill).where(at);
  }
  return changed.length > 0;
}
