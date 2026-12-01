// The native clients' JSON API on the seeded demo database, signed in for real through better-auth as the demo user:
// 401 without a session, 200 with one, a bad `?d=` falls back to today, and every view model survives JSON as is.
import fs from "node:fs";
import { hashPassword } from "better-auth/crypto";
import { and, desc, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuth } from "@/server/auth";
import type { Db } from "@/server/db";
import { account, exercises, profile, sleepSessions, user } from "@/server/db/schema";
import { DEMO_EMAIL, DEMO_PASSWORD } from "@/server/demo";
import { NOW, PROFILE, seeded, USER } from "@/server/testing";
import { GET as home } from "./home/route";
import { GET as journal } from "./journal/route";
import { GET as me } from "./me/route";
import { GET as recovery } from "./recovery/route";
import { GET as sleep } from "./sleep/route";
import { GET as strain } from "./strain/route";
import { GET as trends } from "./trends/route";
import { GET as activities } from "./activities/route";
import { GET as activity } from "./activity/[id]/route";
import { GET as health } from "./health/route";
import { GET as fitness } from "./health/fitness/route";
import { GET as healthspan } from "./health/healthspan/route";
import { GET as heartRate } from "./health/heart-rate/route";
import { GET as monitor } from "./health/monitor/route";
import { GET as stress } from "./health/stress/route";
import { GET as journalInsights } from "./journal/insights/route";
import { GET as journalLog } from "./journal/log/route";
import { GET as metric } from "./metric/[key]/route";
import { GET as nap } from "./nap/[id]/route";
import { GET as reports } from "./reports/route";
import { GET as report } from "./reports/[period]/route";
import { GET as trend } from "./trend/[key]/route";
import { GET as weekly } from "./weekly/[screen]/route";
import { GET as calendar } from "./calendar/route";
import { GET as more } from "./more/route";
import { GET as howItWorks } from "./how-it-works/route";
import { GET as yourData } from "./data/route";

const h = vi.hoisted(() => ({ requestSync: vi.fn() }));
vi.mock("@/server/worker", () => ({ requestSync: h.requestSync }));

/** Seeded NOW (2026-10-02 14:00 Kolkata) is "today". */
const TODAY = "2026-10-02";
const DAY_ROUTES = { home, sleep, recovery, strain, journal } as const;

let db: Db;
let cookie: string;

/** Paths in a value that JSON would drop or change: Date, Map, Set, functions, non-finite numbers, undefined in arrays. */
function nonJson(v: unknown, path = "$"): string[] {
  if (v === null || typeof v === "string" || typeof v === "boolean") return [];
  if (typeof v === "number") return Number.isFinite(v) ? [] : [path];
  if (typeof v !== "object") return v === undefined ? [] : [path];
  if (v instanceof Date || v instanceof Map || v instanceof Set) return [path];
  if (Array.isArray(v)) return v.flatMap((x, i) => (x === undefined ? [`${path}[${i}]`] : nonJson(x, `${path}[${i}]`)));
  if (Object.getPrototypeOf(v) !== Object.prototype) return [path];
  return Object.entries(v).flatMap(([k, x]) => nonJson(x, `${path}.${k}`));
}

const req = (path: string, withCookie = true) => new NextRequest(`http://pulse:3000${path}`, { headers: withCookie ? { cookie } : {} });

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW * 1000 });
});
afterAll(() => vi.useRealTimers());

beforeEach(async () => {
  db = await seeded();
  // The seeded user becomes the demo account (data, profile and a password), as `pnpm seed:demo` sets one up.
  await db.update(user).set({ email: DEMO_EMAIL, name: "Demo", username: "demo" }).where(eq(user.id, USER));
  await db.insert(account).values({ providerId: "credential", accountId: String(USER), userId: USER, password: await hashPassword(DEMO_PASSWORD) });
  await db.insert(profile).values({ userId: USER, ...PROFILE, updatedAt: 0 }).onConflictDoNothing();
  const res = await getAuth().api.signInEmail({ body: { email: DEMO_EMAIL, password: DEMO_PASSWORD }, asResponse: true });
  expect(res.status).toBe(200);
  cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  h.requestSync.mockClear();
});

describe("/api/v1", () => {
  it("is a JSON 401 without a session on every route", async () => {
    for (const [name, GET] of Object.entries({ ...DAY_ROUTES, me, trends })) {
      const res = await GET(req(`/api/v1/${name}`, false));
      expect(res.status, name).toBe(401);
      expect(await res.json(), name).toEqual({ error: "signed_out" });
    }
    const stale = await home(new NextRequest("http://pulse:3000/api/v1/home", { headers: { cookie: "better-auth.session_token=nope.nope" } }));
    expect(stale.status).toBe(401);
    expect(h.requestSync).not.toHaveBeenCalled();
  });

  it("/more, /how-it-works and /data: 401 signed out, their view models signed in", async () => {
    for (const [name, GET] of Object.entries({ more, "how-it-works": howItWorks, data: yourData })) {
      const out = await GET(req(`/api/v1/${name}`, false));
      expect(out.status, name).toBe(401);
      const res = await GET(req(`/api/v1/${name}`));
      expect(res.status, name).toBe(200);
      expect(nonJson(await res.clone().json()), name).toEqual([]);
    }
    const m = await (await more(req("/api/v1/more"))).json();
    expect(m).toMatchObject({ behaviours: { shown: expect.any(Number), total: expect.any(Number) }, coach: false });
    expect(m.version).toBeTypeOf("string");
    const docs = await (await howItWorks(req("/api/v1/how-it-works"))).json();
    expect(docs.scores.length).toBeGreaterThan(0);
    expect(docs.scores[0]).toMatchObject({ slug: expect.any(String), name: expect.any(String), sections: expect.any(Array) });
    const data = await (await yourData(req("/api/v1/data"))).json();
    expect(data).toMatchObject({ days: expect.any(Number), answers: expect.any(Number), coach: false });
  });

  it("/me: the demo user and their shell status, and it nudges the worker", async () => {
    const res = await me(req("/api/v1/me"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.user).toEqual({ userId: USER, email: DEMO_EMAIL, name: "Demo", username: "demo", image: null });
    expect(body.status).toBeTypeOf("object");
    expect(body).toHaveProperty("avatar");
    expect(body.coach).toBeTypeOf("boolean");
    expect(h.requestSync).toHaveBeenCalledWith({ userId: USER });
  });

  it("every day screen is a 200 whose JSON is its view model unchanged", async () => {
    for (const [name, GET] of Object.entries(DAY_ROUTES)) {
      const res = await GET(req(`/api/v1/${name}?d=2026-09-30`));
      expect(res.status, name).toBe(200);
      expect(res.headers.get("cache-control"), name).toBe("no-store");
      expect(res.headers.get("content-type"), name).toMatch(/^application\/json/);
      const body = await res.json();
      expect(Object.keys(body).length, name).toBeGreaterThan(0);
      expect(nonJson(body), name).toEqual([]);
    }
  });

  it("the view models hold no Date, Map, Set or non-finite number (nothing the JSON would change)", async () => {
    const { ctxOf } = await import("@/server/queries/common");
    const ctx = await ctxOf(db, USER);
    const { getHome } = await import("@/server/queries/home");
    const { getSleep } = await import("@/server/queries/sleep");
    const { getRecovery } = await import("@/server/queries/recovery");
    const { getStrain } = await import("@/server/queries/strain");
    const { getJournal } = await import("@/server/queries/journal");
    const { getTrends, TREND_METRICS } = await import("@/server/queries/trends");
    const { getShellStatus } = await import("@/server/queries/settings");
    const vms: Record<string, unknown> = {
      home: await getHome(TODAY, ctx),
      sleep: await getSleep(TODAY, ctx),
      recovery: await getRecovery(TODAY, ctx),
      strain: await getStrain(TODAY, ctx),
      journal: await getJournal(TODAY, ctx),
      status: await getShellStatus(ctx),
    };
    for (const m of TREND_METRICS) vms[`trends:${m.key}`] = await getTrends(m.key, ctx);
    for (const [name, vm] of Object.entries(vms)) expect(nonJson(vm), name).toEqual([]);
    // The top-level keys, for the native client's decoders (written only when asked).
    if (process.env.PULSE_API_KEYS) {
      const keys = Object.fromEntries(Object.entries(vms).filter(([k]) => !k.startsWith("trends:") || k === "trends:recovery").map(([k, v]) => [k, Object.keys(v as object)]));
      fs.writeFileSync(process.env.PULSE_API_KEYS, JSON.stringify(keys, null, 2));
    }
  });

  it("a missing, unparsable, future or too-old d is today", async () => {
    for (const [name, GET] of Object.entries(DAY_ROUTES)) {
      const today = await (await GET(req(`/api/v1/${name}?d=${TODAY}`))).text();
      for (const d of ["", "garbage", "2026-02-31", "2026-10-03", "2099-01-01", "1990-01-01"]) {
        const res = await GET(req(`/api/v1/${name}${d ? `?d=${d}` : ""}`));
        expect(res.status, `${name} ${d}`).toBe(200);
        expect(await res.text(), `${name} ${d}`).toBe(today);
      }
    }
    // A real past day is not today.
    expect(await (await home(req("/api/v1/home?d=2026-09-20"))).text()).not.toBe(await (await home(req(`/api/v1/home?d=${TODAY}`))).text());
  });

  it("/trends: a known metric, recovery by default, 400 on an unknown one", async () => {
    const res = await trends(req("/api/v1/trends?metric=hrv"));
    expect(res.status).toBe(200);
    expect((await res.json()).metric).toBe("hrv");
    expect((await (await trends(req("/api/v1/trends"))).json()).metric).toBe("recovery");
    for (const m of ["nope", "__proto__", "Recovery"]) {
      const bad = await trends(req(`/api/v1/trends?metric=${m}`));
      expect(bad.status, m).toBe(400);
      expect(await bad.json()).toEqual({ error: "invalid_metric" });
    }
  });

  it("/calendar: the month's three scores per day, 400 on a bad month", async () => {
    const res = await calendar(req("/api/v1/calendar?month=2026-09"));
    expect(res.status).toBe(200);
    const vm = (await res.json()) as { month: string; days: { day: string; recovery: number | null }[] };
    expect(vm.month).toBe("2026-09");
    expect(vm.days).toHaveLength(30);
    expect(vm.days.some((d) => d.recovery !== null)).toBe(true);
    for (const m of ["", "2026-13", "2026-9", "x"]) expect((await calendar(req(`/api/v1/calendar?month=${m}`))).status, m).toBe(400);
    expect((await calendar(req("/api/v1/calendar?month=2026-09", false))).status).toBe(401);
  });

  it("is a 409 profile_missing before onboarding", async () => {
    await db.delete(profile).where(eq(profile.userId, USER));
    const res = await home(req("/api/v1/home"));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "profile_missing" });
  });
});

/** A dynamic route's context, as Next hands it over. */
const at = <K extends string>(k: K, v: string) => ({ params: Promise.resolve({ [k]: v } as Record<K, string>) });

describe("/api/v1 detail screens", () => {
  /** A seeded workout and nap (not the main sleep), newest first. */
  async function ids() {
    const [e] = await db.select({ id: exercises.id }).from(exercises).where(eq(exercises.userId, USER)).orderBy(desc(exercises.startTs)).limit(1);
    const [n] = await db
      .select({ id: sleepSessions.id })
      .from(sleepSessions)
      .where(and(eq(sleepSessions.userId, USER), eq(sleepSessions.isMain, false)))
      .orderBy(desc(sleepSessions.startTs))
      .limit(1);
    return { activityId: e?.id, napId: n?.id };
  }

  /** Every new route with a request that should succeed; the name is the dump's file name. */
  async function calls() {
    const { activityId, napId } = await ids();
    expect(activityId).toBeTruthy();
    const out: [string, () => Promise<Response>][] = [
      ["health", () => health(req("/api/v1/health"))],
      ["health-fitness", () => fitness(req("/api/v1/health/fitness"))],
      ["health-healthspan", () => healthspan(req("/api/v1/health/healthspan?d=2026-09-30"))],
      ["health-heart-rate", () => heartRate(req("/api/v1/health/heart-rate?d=2026-09-30"))],
      ["health-monitor", () => monitor(req("/api/v1/health/monitor?d=2026-09-30"))],
      ["health-stress", () => stress(req("/api/v1/health/stress?d=2026-09-30"))],
      ["journal-insights", () => journalInsights(req("/api/v1/journal/insights"))],
      ["journal-log", () => journalLog(req("/api/v1/journal/log?d=2026-09-30"))],
      ["activities", () => activities(req("/api/v1/activities"))],
      ["activity", () => activity(req(`/api/v1/activity/${activityId}`), at("id", String(activityId)))],
      ["reports", () => reports(req("/api/v1/reports"))],
      ["trend-recovery", () => trend(req("/api/v1/trend/recovery?r=m"), at("key", "recovery"))],
      ["trend-zones13", () => trend(req("/api/v1/trend/zones13?r=6m"), at("key", "zones13"))],
      ["weekly-recovery", () => weekly(req("/api/v1/weekly/recovery"), at("screen", "recovery"))],
      ["weekly-sleep", () => weekly(req("/api/v1/weekly/sleep"), at("screen", "sleep"))],
      ["weekly-strain", () => weekly(req("/api/v1/weekly/strain"), at("screen", "strain"))],
      ["metric-steps", () => metric(req("/api/v1/metric/steps"), at("key", "steps"))],
      ["metric-hrv", () => metric(req("/api/v1/metric/hrv"), at("key", "hrv"))],
      ["metric-calories", () => metric(req("/api/v1/metric/calories"), at("key", "calories"))],
      ["metric-weight", () => metric(req("/api/v1/metric/weight"), at("key", "weight"))],
    ];
    if (napId) out.push(["nap", () => nap(req(`/api/v1/nap/${napId}`), at("id", String(napId)))]);
    return out;
  }

  it("is a JSON 401 without a session", async () => {
    const anon = (path: string) => req(path, false);
    const results = [
      await health(anon("/api/v1/health")),
      await fitness(anon("/api/v1/health/fitness")),
      await healthspan(anon("/api/v1/health/healthspan")),
      await heartRate(anon("/api/v1/health/heart-rate")),
      await monitor(anon("/api/v1/health/monitor")),
      await stress(anon("/api/v1/health/stress")),
      await journalInsights(anon("/api/v1/journal/insights")),
      await journalLog(anon("/api/v1/journal/log")),
      await activities(anon("/api/v1/activities")),
      await activity(anon("/api/v1/activity/x"), at("id", "x")),
      await nap(anon("/api/v1/nap/x"), at("id", "x")),
      await metric(anon("/api/v1/metric/steps"), at("key", "steps")),
      await trend(anon("/api/v1/trend/recovery"), at("key", "recovery")),
      await weekly(anon("/api/v1/weekly/sleep"), at("screen", "sleep")),
      await reports(anon("/api/v1/reports")),
      await report(anon("/api/v1/reports/2026-09"), at("period", "2026-09")),
    ];
    for (const res of results) {
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "signed_out" });
    }
  });

  it("every route is a 200 whose JSON is its view model unchanged", async () => {
    const dump = process.env.PULSE_API_DUMP;
    if (dump) fs.mkdirSync(dump, { recursive: true });
    for (const [name, call] of await calls()) {
      const res = await call();
      expect(res.status, name).toBe(200);
      expect(res.headers.get("cache-control"), name).toBe("no-store");
      const body = await res.json();
      expect(nonJson(body), name).toEqual([]);
      if (dump) fs.writeFileSync(`${dump}/${name}.json`, JSON.stringify(body, null, 2));
    }
    // The newest report of each kind, to see a report's whole shape.
    const archive = await (await reports(req("/api/v1/reports"))).json();
    for (const kind of ["weeks", "months"] as const) {
      const period = archive[kind][0]?.period;
      expect(period, kind).toBeTruthy();
      const res = await report(req(`/api/v1/reports/${period}`), at("period", period));
      expect(res.status, period).toBe(200);
      const body = await res.json();
      expect(body.period).toBe(period);
      if (dump) fs.writeFileSync(`${dump}/report-${kind}.json`, JSON.stringify(body, null, 2));
    }
  });

  it("404s an unknown key, id, screen or period", async () => {
    const results = [
      await trend(req("/api/v1/trend/nope"), at("key", "nope")),
      await trend(req("/api/v1/trend/__proto__"), at("key", "__proto__")),
      await metric(req("/api/v1/metric/nope"), at("key", "nope")),
      await activity(req("/api/v1/activity/nope"), at("id", "nope")),
      await nap(req("/api/v1/nap/nope"), at("id", "nope")),
      await weekly(req("/api/v1/weekly/home"), at("screen", "home")),
      await weekly(req("/api/v1/weekly/toString"), at("screen", "toString")),
      await report(req("/api/v1/reports/garbage"), at("period", "garbage")),
    ];
    for (const res of results) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "not_found" });
    }
    // A well-formed period with no report points at the latest one.
    const none = await report(req("/api/v1/reports/2020-01"), at("period", "2020-01"));
    expect(none.status).toBe(404);
    const body = await none.json();
    expect(body.error).toBe("no_data");
    expect(body.latest?.period).toMatch(/^\d{4}-\d{2}$/);
  });

  it("reads its parameters as the pages do", async () => {
    const recovery = await (await trend(req("/api/v1/trend/recovery?r=w&p=1"), at("key", "recovery"))).json();
    expect([recovery.key, recovery.range, recovery.offset]).toEqual(["recovery", "w", 1]);
    const fallback = await (await trend(req("/api/v1/trend/recovery?r=bad&p=-3"), at("key", "recovery"))).json();
    expect([fallback.range, fallback.offset]).toEqual(["m", 0]);

    const sleep = await (await weekly(req(`/api/v1/weekly/sleep?d=${TODAY}`), at("screen", "sleep"))).json();
    expect(sleep.map((t: { key: string; range: string }) => t.key)).toEqual(["sleep", "hours", "hours_need", "restorative", "consistency", "time_in_bed", "efficiency"].filter((k) => sleep.some((t: { key: string }) => t.key === k)));
    expect(sleep.every((t: { range: string; to: string }) => t.range === "w" && t.to === TODAY)).toBe(true);

    expect((await (await journalInsights(req("/api/v1/journal/insights?m=hrv"))).json()).metric).toBe("hrv");
    expect((await (await journalInsights(req("/api/v1/journal/insights?m=junk"))).json()).metric).toBe("recovery");

    expect((await (await journalLog(req("/api/v1/journal/log?d=2026-09-20"))).json()).day).toBe("2026-09-20");
    expect((await (await metric(req("/api/v1/metric/steps?d=2026-09-20"), at("key", "steps"))).json()).day).toBe("2026-09-20");
    expect((await (await activities(req("/api/v1/activities?days=60"))).json()).days).toBeGreaterThanOrEqual(60);
  });
});
