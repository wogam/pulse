// The native clients' JSON API on the seeded demo database, signed in for real through better-auth as the demo user:
// 401 without a session, 200 with one, a bad `?d=` falls back to today, and every view model survives JSON as is.
import fs from "node:fs";
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuth } from "@/server/auth";
import type { Db } from "@/server/db";
import { account, profile, user } from "@/server/db/schema";
import { DEMO_EMAIL, DEMO_PASSWORD } from "@/server/demo";
import { NOW, PROFILE, seeded, USER } from "@/server/testing";
import { GET as home } from "./home/route";
import { GET as journal } from "./journal/route";
import { GET as me } from "./me/route";
import { GET as recovery } from "./recovery/route";
import { GET as sleep } from "./sleep/route";
import { GET as strain } from "./strain/route";
import { GET as trends } from "./trends/route";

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

  it("/me: the demo user and their shell status, and it nudges the worker", async () => {
    const res = await me(req("/api/v1/me"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.user).toEqual({ userId: USER, email: DEMO_EMAIL, name: "Demo", username: "demo", image: null });
    expect(body.status).toBeTypeOf("object");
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

  it("is a 409 profile_missing before onboarding", async () => {
    await db.delete(profile).where(eq(profile.userId, USER));
    const res = await home(req("/api/v1/home"));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "profile_missing" });
  });
});
