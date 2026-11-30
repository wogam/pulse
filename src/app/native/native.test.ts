// The native app's web sheet, signed in for real through better-auth: the app's session goes to the sheet with a
// one-time token (POST /api/v1/handoff → /native/open), and back to the app when the flow ends (/native/done).
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as handoff } from "@/app/api/v1/handoff/route";
import { getAuth, requestUser } from "@/server/auth";
import type { Db } from "@/server/db";
import { account, profile, user } from "@/server/db/schema";
import { DEMO_EMAIL, DEMO_PASSWORD } from "@/server/demo";
import { nativePage } from "@/server/native";
import { PROFILE, seeded, USER } from "@/server/testing";
import { GET as done } from "./done/route";
import { GET as open } from "./open/route";

let db: Db;
let cookie: string;

const cookieOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const get = (path: string, c = "") => new NextRequest(`http://pulse:3000${path}`, { headers: c ? { cookie: c } : {} });
const post = (path: string, body: unknown, c = cookie) =>
  new NextRequest(`http://pulse:3000${path}`, { method: "POST", body: JSON.stringify(body), headers: { cookie: c, "content-type": "application/json" } });

beforeEach(async () => {
  db = await seeded();
  await db.update(user).set({ email: DEMO_EMAIL, name: "Demo", username: "demo" }).where(eq(user.id, USER));
  await db.insert(account).values({ providerId: "credential", accountId: String(USER), userId: USER, password: await hashPassword(DEMO_PASSWORD) });
  await db.insert(profile).values({ userId: USER, ...PROFILE, updatedAt: 0 }).onConflictDoNothing();
  const res = await getAuth().api.signInEmail({ body: { email: DEMO_EMAIL, password: DEMO_PASSWORD }, asResponse: true });
  cookie = cookieOf(res);
});

describe("nativePage", () => {
  it("allows only the sheet's pages, keeping their query", () => {
    expect(nativePage("/onboarding")).toBe("/onboarding");
    expect(nativePage("/oauth/start?switch=1")).toBe("/oauth/start?switch=1");
    for (const bad of [null, "", "onboarding", "//evil.example/onboarding", "https://evil.example/", "/\\evil.example", "/admin", "/onboarding/../admin"])
      expect(nativePage(bad), String(bad)).toBeNull();
  });
});

describe("the native sheet", () => {
  it("handoff → open: the sheet gets this session's cookie and the sheet cookie, once", async () => {
    expect((await handoff(post("/api/v1/handoff", { next: "/onboarding" }, ""))).status).toBe(401);
    expect((await handoff(post("/api/v1/handoff", { next: "/admin" }))).status).toBe(400);
    const res = await handoff(post("/api/v1/handoff", { next: "/oauth/start" }));
    expect(res.status).toBe(200);
    const { path } = (await res.json()) as { path: string };
    expect(path).toMatch(/^\/native\/open\?next=%2Foauth%2Fstart&token=/);

    const opened = await open(get(path));
    expect(opened.status).toBe(303);
    expect(opened.headers.get("location")).toBe("/oauth/start");
    const sheet = cookieOf(opened);
    expect(sheet).toContain("pulse-native=1");
    expect((await requestUser(get("/", sheet)))?.userId).toBe(USER);

    // One use only.
    expect((await open(get(path))).status).toBe(400);
  });

  it("open without a token (sign-up) marks the sheet only; an unknown page is a 400", async () => {
    const res = await open(get("/native/open?next=/signup"));
    expect(res.headers.get("location")).toBe("/signup");
    expect(cookieOf(res)).toBe("pulse-native=1");
    expect((await open(get("/native/open?next=/admin"))).status).toBe(400);
  });

  it("done: back to the app with a token that signs it in, and Google's result", async () => {
    const res = await done(get("/native/done?oauth=connected", `${cookie}; pulse-native=1`));
    const back = new URL(res.headers.get("location")!);
    expect(back.protocol).toBe("pulsenative:");
    expect(back.searchParams.get("oauth")).toBe("connected");
    expect(res.headers.getSetCookie().join()).toContain("pulse-native=; Path=/; Max-Age=0");
    const verified = await getAuth().api.verifyOneTimeToken({ body: { token: back.searchParams.get("token")! }, asResponse: true });
    expect(verified.status).toBe(200);
    expect((await requestUser(get("/", cookieOf(verified))))?.userId).toBe(USER);
  });

  it("done: a new account goes through onboarding first; signed out comes back without a token; outside a sheet it is Home", async () => {
    await db.delete(profile).where(eq(profile.userId, USER));
    expect((await done(get("/native/done", `${cookie}; pulse-native=1`))).headers.get("location")).toBe("/onboarding");
    expect((await done(get("/native/done", "pulse-native=1"))).headers.get("location")).toBe("pulsenative://done");
    expect((await done(get("/native/done", cookie))).headers.get("location")).toBe("/");
  });

  it("the token can't be minted by a client over HTTP", async () => {
    const res = await getAuth().handler(new Request("http://pulse:3000/api/auth/one-time-token/generate", { headers: { cookie } }));
    expect(res.status).toBe(400);
  });
});
