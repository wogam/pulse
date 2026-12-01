// The native clients' write routes on the seeded demo database, signed in for real as the demo user: each answers 401
// without a session, saves what the web's Server Action saves, and turns a refusal into a 400 with the form's message.
import { hashPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import type { UIMessage } from "ai";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuth } from "@/server/auth";
import { saveChat, setCoachMode } from "@/server/coach/store";
import type { Db } from "@/server/db";
import { account, dashboardMetrics, journalEntries, journalNotes, profile, user } from "@/server/db/schema";
import { DEMO_EMAIL, DEMO_PASSWORD } from "@/server/demo";
import { NOW, PROFILE, seeded, USER } from "@/server/testing";
import * as behaviours from "./journal/behaviours/route";
import * as checkin from "./journal/checkin/route";
import * as log from "./journal/log/route";
import * as logEntry from "./journal/log/[id]/route";
import * as dashboard from "./dashboard/route";
import * as settings from "./settings/route";
import * as settingsProfile from "./settings/profile/route";
import * as coach from "./coach/route";
import * as chats from "./coach/chats/route";
import * as chat from "./coach/chats/[id]/route";
import * as consent from "./coach/consent/route";
import * as preferences from "./coach/preferences/route";
import * as avatar from "./account/avatar/route";
import * as admin from "./admin/route";
import * as adminAccess from "./admin/access/route";
import * as adminInvites from "./admin/invites/route";
import * as adminInvite from "./admin/invites/[id]/route";
import * as adminPerson from "./admin/people/[id]/route";
import * as adminSignOut from "./admin/people/[id]/sign-out/route";
import * as adminCoach from "./admin/coach/route";

const h = vi.hoisted(() => ({ requestSync: vi.fn(), google: false }));
vi.mock("@/server/worker", () => ({ requestSync: h.requestSync }));
// The coach exists on Google instances only: its test turns this on.
vi.mock("@/server/config", async (orig) => {
  const real = await orig<typeof import("@/server/config")>();
  return { ...real, getConfig: () => (h.google ? { ...real.getConfig(), dataSource: "google" as const } : real.getConfig()) };
});
// Outside a Next request there is no cache to revalidate.
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const TODAY = "2026-10-02";
let db: Db;
let cookie: string;

const call = (method: string, path: string, body?: unknown, withCookie = true) =>
  new NextRequest(`http://pulse:3000${path}`, {
    method,
    headers: { ...(withCookie && { cookie }), ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) });

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW * 1000 });
});
afterAll(() => vi.useRealTimers());

beforeEach(async () => {
  db = await seeded();
  await db.update(user).set({ email: DEMO_EMAIL, name: "Demo", username: "demo" }).where(eq(user.id, USER));
  await db.insert(account).values({ providerId: "credential", accountId: String(USER), userId: USER, password: await hashPassword(DEMO_PASSWORD) });
  await db.insert(profile).values({ userId: USER, ...PROFILE, updatedAt: 0 }).onConflictDoNothing();
  const res = await getAuth().api.signInEmail({ body: { email: DEMO_EMAIL, password: DEMO_PASSWORD }, asResponse: true });
  cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  h.requestSync.mockClear();
  h.google = false;
});

describe("/api/v1 writes", () => {
  it("is a JSON 401 without a session, and nothing is written", async () => {
    const res = await checkin.PUT(call("PUT", "/api/v1/journal/checkin", { day: TODAY, entries: [{ tag: "alcohol", value: true }] }, false));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "signed_out" });
    for (const r of [await dashboard.PUT(call("PUT", "/api/v1/dashboard", { keys: ["steps"] }, false)), await log.POST(call("POST", "/api/v1/journal/log", { kind: "water", ml: 250 }, false))]) {
      expect(r.status).toBe(401);
    }
    expect(await db.select().from(dashboardMetrics)).toEqual([]);
  });

  it("check-in: GET has each question's follow-up and the sections; PUT saves the answers and the note", async () => {
    const got = await (await checkin.GET(call("GET", `/api/v1/journal/checkin?d=${TODAY}`))).json();
    expect(got.day).toBe(TODAY);
    expect(got.sections.map((s: { key: string }) => s.key)).toEqual(["daytime", "nighttime", "status", "custom"]);
    const alcohol = got.tags.find((t: { tag: string }) => t.tag === "alcohol");
    expect(alcohol?.followUp).toMatchObject({ kind: "count", question: "How many drinks?" });

    await db.delete(journalEntries).where(and(eq(journalEntries.userId, USER), eq(journalEntries.day, TODAY)));
    const res = await checkin.PUT(call("PUT", "/api/v1/journal/checkin", { day: TODAY, entries: [{ tag: "alcohol", value: true, detail: 2 }, { tag: "sauna", value: false }], note: "  Long day  " }));
    expect(res.status).toBe(200);
    const rows = await db.select().from(journalEntries).where(and(eq(journalEntries.userId, USER), eq(journalEntries.day, TODAY)));
    expect(rows.map(({ tag, value, detail }) => ({ tag, value, detail })).sort((a, b) => a.tag.localeCompare(b.tag))).toEqual([
      { tag: "alcohol", value: 1, detail: 2 },
      { tag: "sauna", value: 0, detail: null },
    ]);
    const [note] = await db.select().from(journalNotes).where(and(eq(journalNotes.userId, USER), eq(journalNotes.day, TODAY)));
    expect(note.text).toBe("Long day");
    expect(h.requestSync).toHaveBeenCalledWith({ userId: USER, force: true, pull: false });

    // null clears an answer: no row, so it reads as "not answered".
    await checkin.PUT(call("PUT", "/api/v1/journal/checkin", { day: TODAY, entries: [{ tag: "alcohol", value: null }] }));
    const after = await db.select().from(journalEntries).where(and(eq(journalEntries.userId, USER), eq(journalEntries.day, TODAY), eq(journalEntries.tag, "alcohol")));
    expect(after).toEqual([]);
  });

  it("check-in refusals are a 400 with the sheet's message", async () => {
    const future = await checkin.PUT(call("PUT", "/api/v1/journal/checkin", { day: "2026-10-05", entries: [{ tag: "alcohol", value: true }] }));
    expect(future.status).toBe(400);
    expect(await future.json()).toEqual({ error: "Can’t log a future day" });
    const unknown = await checkin.PUT(call("PUT", "/api/v1/journal/checkin", { day: TODAY, entries: [{ tag: "nope_not_a_tag", value: true }] }));
    expect((await unknown.json()).error).toBe("Unknown tag: nope_not_a_tag");
    const garbage = await checkin.PUT(call("PUT", "/api/v1/journal/checkin", "not an object"));
    expect(garbage.status).toBe(400);
  });

  it("behaviours: GET lists the catalogue, POST adds a custom one, PUT chooses which the journal asks", async () => {
    const got = await (await behaviours.GET(call("GET", "/api/v1/journal/behaviours"))).json();
    expect(got.max).toBe(60);
    expect(got.catalogue.length).toBeGreaterThan(0);
    const added = await behaviours.POST(call("POST", "/api/v1/journal/behaviours", { label: "Cold shower" }));
    expect(await added.json()).toEqual({ tag: "cold_shower" });
    const again = await behaviours.POST(call("POST", "/api/v1/journal/behaviours", { label: "Cold shower" }));
    expect(again.status).toBe(400);
    const res = await behaviours.PUT(call("PUT", "/api/v1/journal/behaviours", { tags: ["alcohol", "cold_shower"] }));
    expect(res.status).toBe(200);
    const shown = (await (await behaviours.GET(call("GET", "/api/v1/journal/behaviours"))).json()).tags.filter((t: { hidden: boolean }) => !t.hidden).map((t: { tag: string }) => t.tag);
    expect(shown.sort()).toEqual(["alcohol", "cold_shower"]);
  });

  it("log: POST keeps a demo entry in Pulse, the day's log lists it, DELETE removes it", async () => {
    const res = await log.POST(call("POST", "/api/v1/journal/log", { kind: "water", ml: 330 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ demo: true });
    const day = await (await log.GET(call("GET", `/api/v1/journal/log?d=${TODAY}`))).json();
    const entry = day.water.entries.find((e: { detail: string }) => e.detail === "330 ml");
    expect(entry).toBeDefined();
    const del = await logEntry.DELETE(call("DELETE", `/api/v1/journal/log/${entry.id}`), params({ id: entry.id }));
    expect(del.status).toBe(200);
    const after = await (await log.GET(call("GET", `/api/v1/journal/log?d=${TODAY}`))).json();
    expect(after.water.entries.some((e: { id: string }) => e.id === entry.id)).toBe(false);

    const bad = await log.POST(call("POST", "/api/v1/journal/log", { kind: "water", ml: 5 }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "At least 10 ml" });
    // Cycle tracking never exists on a male profile.
    const cycle = await log.POST(call("POST", "/api/v1/journal/log", { kind: "ovulation", result: "POSITIVE" }));
    expect(await cycle.json()).toEqual({ error: "Not available for this profile" });
  });

  it("dashboard: GET has the shown metrics and the catalogue; PUT saves an order, and the default as no rows", async () => {
    const got = await (await dashboard.GET(call("GET", "/api/v1/dashboard"))).json();
    expect(got.keys).toEqual(got.defaults);
    expect(got.groups.flatMap((g: { items: unknown[] }) => g.items).length).toBeGreaterThan(got.keys.length);
    expect((await dashboard.PUT(call("PUT", "/api/v1/dashboard", { keys: ["steps", "hrv"] }))).status).toBe(200);
    expect((await (await dashboard.GET(call("GET", "/api/v1/dashboard"))).json()).keys).toEqual(["steps", "hrv"]);
    await dashboard.PUT(call("PUT", "/api/v1/dashboard", { keys: got.defaults }));
    expect(await db.select().from(dashboardMetrics)).toEqual([]);
    const bad = await dashboard.PUT(call("PUT", "/api/v1/dashboard", { keys: ["steps", "steps"] }));
    expect(await bad.json()).toEqual({ error: "A metric is listed twice" });
  });

  it("settings: GET has the profile and account; PUT profile saves, and a bad field comes back by name", async () => {
    const got = await (await settings.GET(call("GET", "/api/v1/settings"))).json();
    expect(got.account).toMatchObject({ email: DEMO_EMAIL, username: "demo", demo: true });
    expect(got.profile).toMatchObject({ birthDate: PROFILE.birthDate, timeFormat: "24" });
    const { birthDate, sex, heightCm, timeZone } = got.profile;
    const res = await settingsProfile.PUT(call("PUT", "/api/v1/settings/profile", { birthDate, sex, maxHr: null, heightCm, timeZone, timeFormat: "12" }));
    expect(res.status).toBe(200);
    expect((await (await settings.GET(call("GET", "/api/v1/settings"))).json()).profile.timeFormat).toBe("12");
    const bad = await settingsProfile.PUT(call("PUT", "/api/v1/settings/profile", { birthDate, sex, maxHr: 50, heightCm, timeZone }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).fields).toEqual({ maxHr: "Between 100 and 240" });
  });

  it("admin: 404 for a member or off Google; an admin reads the dashboard, sets access, invites, changes a person and edits coach text", async () => {
    // A member on Google: Settings hides Admin, and every admin route is a 404.
    h.google = true;
    expect((await (await settings.GET(call("GET", "/api/v1/settings"))).json()).admin).toBe(false);
    expect((await admin.GET(call("GET", "/api/v1/admin"))).status).toBe(404);
    expect((await adminAccess.PUT(call("PUT", "/api/v1/admin/access", { signup: "open" }))).status).toBe(404);
    expect((await admin.GET(call("GET", "/api/v1/admin", undefined, false))).status).toBe(401);
    // An admin, but not a Google instance: still hidden.
    await db.update(user).set({ role: "admin" }).where(eq(user.id, USER));
    h.google = false;
    expect((await admin.GET(call("GET", "/api/v1/admin"))).status).toBe(404);
    h.google = true;
    expect((await (await settings.GET(call("GET", "/api/v1/settings"))).json()).admin).toBe(true);

    const [other] = await db.insert(user).values({ email: "sam@pulse.test", name: "Sam", emailVerified: true }).returning({ id: user.id });
    const dash = await (await admin.GET(call("GET", "/api/v1/admin"))).json();
    expect(dash.me).toEqual({ id: USER, owner: false });
    expect(dash.accounts.map((a: { id: number }) => a.id)).toEqual([USER, other.id]);
    expect(typeof dash.accounts[0].createdAt).toBe("number");
    expect(dash).toMatchObject({ signup: "invite", coach: "off", invites: [] });

    expect((await adminAccess.PUT(call("PUT", "/api/v1/admin/access", { signup: "closed", coach: "chosen" }))).status).toBe(200);
    expect(await (await admin.GET(call("GET", "/api/v1/admin"))).json()).toMatchObject({ signup: "closed", coach: "chosen" });
    expect((await adminAccess.PUT(call("PUT", "/api/v1/admin/access", { signup: "nope" }))).status).toBe(400);

    const { token } = await (await adminInvites.POST(call("POST", "/api/v1/admin/invites", { label: "Alex" }))).json();
    expect(token).toMatch(/^[\w-]{20,}$/);
    const [inv] = (await (await admin.GET(call("GET", "/api/v1/admin"))).json()).invites;
    expect(inv).toMatchObject({ label: "Alex", usedAt: null });
    expect((await adminInvite.DELETE(call("DELETE", `/api/v1/admin/invites/${inv.id}`), params({ id: String(inv.id) }))).status).toBe(200);
    expect((await (await admin.GET(call("GET", "/api/v1/admin"))).json()).invites).toEqual([]);

    const who = params({ id: String(other.id) });
    expect((await adminPerson.PUT(call("PUT", `/api/v1/admin/people/${other.id}`, { role: "admin", coachAllowed: true }), who)).status).toBe(200);
    expect((await (await admin.GET(call("GET", "/api/v1/admin"))).json()).accounts[1]).toMatchObject({ role: "admin", coachAllowed: true });
    expect(await (await adminSignOut.POST(call("POST", `/api/v1/admin/people/${other.id}/sign-out`), who)).json()).toEqual({ sessions: 0 });
    const refused = await adminPerson.DELETE(call("DELETE", `/api/v1/admin/people/${other.id}`), who);
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toBe("Remove admin from this account first.");
    const self = await adminSignOut.POST(call("POST", `/api/v1/admin/people/${USER}/sign-out`), params({ id: String(USER) }));
    expect((await self.json()).error).toBe("Sign yourself out from Settings.");

    const coachVm = await (await adminCoach.GET(call("GET", "/api/v1/admin/coach"))).json();
    expect(coachVm.prose.map((p: { key: string }) => p.key)).toEqual(["instructions", "summary_instructions", "workout_glance"]);
    expect(coachVm.tools.length).toBeGreaterThan(0);
    expect((await adminCoach.PUT(call("PUT", "/api/v1/admin/coach", { key: "workout_glance", body: "Say one thing." }))).status).toBe(200);
    const glance = (await (await adminCoach.GET(call("GET", "/api/v1/admin/coach"))).json()).prose[2];
    expect(glance).toMatchObject({ current: "Say one thing.", versions: [{ body: "Say one thing.", by: "demo" }] });
    expect((await adminCoach.PUT(call("PUT", "/api/v1/admin/coach", { key: "nope", body: "x" }))).status).toBe(400);
  });

  it("coach: off for the account answers access false and 403 on writes; on, a saved chat reads back for the app", async () => {
    h.google = true;
    await setCoachMode(db, "off");
    expect(await (await coach.GET(call("GET", "/api/v1/coach"))).json()).toEqual({ access: false });
    const refused = await consent.PUT(call("PUT", "/api/v1/coach/consent", { on: true }));
    expect(refused.status).toBe(403);

    await setCoachMode(db, "everyone");
    expect((await consent.PUT(call("PUT", "/api/v1/coach/consent", { on: true }))).status).toBe(200);
    expect((await preferences.PUT(call("PUT", "/api/v1/coach/preferences", { instructions: "  Short answers.  " }))).status).toBe(200);
    const got = await (await coach.GET(call("GET", "/api/v1/coach"))).json();
    expect(got).toMatchObject({ access: true, consent: true, instructions: "Short answers.", provider: null });
    expect(got.suggestions[0]).toEqual({ key: "brief", text: "Today's brief" });

    const id = "chat-native-1";
    const messages = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Log a glass of water" }] },
      {
        id: "a1",
        role: "assistant",
        parts: [
          { type: "tool-get_day", toolCallId: "t0", state: "output-available", input: {}, output: {} },
          { type: "text", text: "Shall I log it?" },
          { type: "tool-log_water", toolCallId: "t1", state: "approval-requested", input: { ml: 250 }, approval: { id: "ap1" } },
        ],
      },
    ] as unknown as UIMessage[];
    await saveChat(db, USER, id, messages);
    const list = await (await chats.GET(call("GET", "/api/v1/coach/chats"))).json();
    expect(list.groups[0].chats[0]).toMatchObject({ id, title: "Log a glass of water" });
    const read = await (await chat.GET(call("GET", `/api/v1/coach/chats/${id}`), params({ id }))).json();
    expect(read.messages[1].parts).toEqual([
      { type: "tool", text: "Looking at your day…", state: "done" },
      { type: "text", text: "Shall I log it?" },
      { type: "log", title: "Water", detail: "250 ml", when: "Now", state: "pending", note: null, approvalId: "ap1" },
    ]);
    expect((await chat.GET(call("GET", "/api/v1/coach/chats/someone-elses"), params({ id: "someone-elses" }))).status).toBe(404);
    expect((await chat.DELETE(call("DELETE", `/api/v1/coach/chats/${id}`), params({ id }))).status).toBe(200);
    expect((await chat.GET(call("GET", `/api/v1/coach/chats/${id}`), params({ id }))).status).toBe(404);
  });

  it("avatar: PUT stores a photo and answers its src, a wrong type is a 400, DELETE removes it", async () => {
    const put = (file: File) => {
      const form = new FormData();
      form.set("photo", file);
      return avatar.PUT(new NextRequest("http://pulse:3000/api/v1/account/avatar", { method: "PUT", headers: { cookie }, body: form }));
    };
    expect((await avatar.PUT(new NextRequest("http://pulse:3000/api/v1/account/avatar", { method: "PUT" }))).status).toBe(401);
    const bad = await put(new File(["x"], "a.gif", { type: "image/gif" }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "Use a JPEG, PNG or WebP photo" });
    const ok = await put(new File([new Uint8Array([0xff, 0xd8, 0xff])], "a.jpg", { type: "image/jpeg" }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).avatar).toMatch(/^\/avatar\?v=\d+$/);
    const gone = await avatar.DELETE(call("DELETE", "/api/v1/account/avatar"));
    expect(String((await gone.json()).avatar)).not.toMatch(/^\/avatar\?v=/);
  });
});
