// Pulse's on-device engine: the server's own pipeline, scoring, queries, writes, coach and Google sync, bundled for
// the iOS app's hidden WKWebView (scripts/build-local.ts), with PGlite as the database. The app sends the same
// requests it sends a server (/api/v1/*, /sync, /export/*, /api/coach) and gets the same JSON back, so no screen
// knows which one answered. Only one person uses it: the demo user, or the phone's owner with their Google account.
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { setLocalUser } from "./shims/auth";
import { setLocalEnv, getConfig } from "./shims/config";
import { log, nativeFetch, post, toBase64, fromBase64 } from "./bridge";
import { ROUTES } from "./routes.gen";
import { type Db, migrateDb, setDb } from "../server/db";
import * as schema from "../server/db/schema";
import { connectedGoogleEmail, forgetSyncedData, setGoogleAccount } from "../server/avatar";
import { setCoachMode } from "../server/coach/store";
import { ensureDefaultTags } from "../server/journalTags";
import { recomputeIfNeeded } from "../server/pipeline";
import { bucketOf, compactHr } from "../server/samples";
import { exchangeCode, GoogleError, LOGIN_SCOPES, SCOPES } from "../server/sources/google/oauth";
import { googleSource } from "../server/sources/google/sync";
import { DEMO_PROFILE, ensureDemoUser, seedSource } from "../server/sources/seed/generate";
import { getProfile, saveProfile } from "../server/profile";
import { createWorker, requestSync, type Worker } from "../server/worker";

const RAW_HR_DAYS = 30; // as the server's worker keeps it
/** The phone's owner in Google mode. Never shown as an address: Settings shows the connected Google account. */
const OWNER_EMAIL = "owner@this-iphone.local";
const ORIGIN = "https://pulse.local";

// ── Console and fetch go through the app ────────────────────────────────────

const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  return /^https?:\/\//.test(url) ? nativeFetch(input, init) : realFetch(input, init);
}) as typeof fetch;
for (const level of ["info", "warn", "error"] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => {
    original(...args);
    log(level, args);
  };
}
console.log = console.info;

// ── State ───────────────────────────────────────────────────────────────────

type Mode = "demo" | "google";
type BootOptions = {
  mode: Mode;
  /** The iOS OAuth client (Google mode). */
  clientId?: string;
  /** 32+ random characters the app keeps in the Keychain: seals coach API keys at rest. */
  secret: string;
  /** The saved database (dumpDataDir, gzipped), or null on first run. */
  dataDir: string | null;
};

let pg: PGlite | undefined;
let db: Db | undefined;
let userId: number | undefined;
let worker: Worker | undefined;
/** Something was written since the last dump: the app saves the data directory when this is set. */
let changed = false;
let booting: Promise<{ userId: number; mode: Mode }> | undefined;

const PARSERS = { 20: (v: string) => Number(v), 1700: (v: string) => Number(v) };

async function open(o: BootOptions) {
  setLocalEnv({
    NODE_ENV: "production",
    DATA_SOURCE: o.mode,
    GOOGLE_CLIENT_ID: o.mode === "google" ? o.clientId : undefined,
    BETTER_AUTH_SECRET: o.secret,
    APP_URL: ORIGIN,
  });
  getConfig(); // fails now on a bad setup, not inside the first request
  const [pgliteWasmModule, initdbWasmModule, fsBundle] = await Promise.all([wasm("pglite.wasm"), wasm("initdb.wasm"), asset("pglite.data").then((r) => r.blob())]);
  pg = await PGlite.create({
    parsers: PARSERS,
    pgliteWasmModule,
    initdbWasmModule,
    fsBundle,
    ...(o.dataDir ? { loadDataDir: new Blob([fromBase64(o.dataDir) as BlobPart]) } : {}),
  });
  db = drizzle(pg, { schema }) as unknown as Db;
  setDb(db);
  await migrateDb(db);

  userId = o.mode === "demo" ? await ensureDemoUser(db) : await ensureOwner(db);
  // The demo person exists before the first seed run lands, so the app opens on Home, not the profile form.
  if (o.mode === "demo" && !(await getProfile(db, userId))) await saveProfile(db, userId, DEMO_PROFILE);
  await ensureDefaultTags(db, userId);
  if (o.mode === "google") await setCoachMode(db, "everyone"); // the owner brings their own key
  setLocalUser(userId);

  const source = o.mode === "google" ? googleSource : seedSource;
  const id = userId;
  worker = createWorker({
    name: o.mode === "google" ? "google" : "seed",
    source,
    recompute: async (uid, didChange) => {
      await recomputeIfNeeded(uid, didChange);
      await compactHr(db!, uid, bucketOf(Date.now() / 1000) - RAW_HR_DAYS);
      changed = true;
    },
    users: async () => [id],
    log: console,
  });
  (globalThis as typeof globalThis & { __pulseWorker?: Worker }).__pulseWorker = worker;
  worker.start();
  changed = !o.dataDir;
  return { userId, mode: o.mode };
}

/** PGlite's files, from beside the bundle (the app's scheme handler serves the Engine folder). */
async function asset(name: string): Promise<Response> {
  const res = await realFetch(new URL(`./${name}`, import.meta.url));
  if (!res.ok) throw new Error(`engine asset ${name}: HTTP ${res.status}`);
  return res;
}
const wasm = async (name: string) => WebAssembly.compile(await (await asset(name)).arrayBuffer());

async function ensureOwner(d: Db): Promise<number> {
  const [found] = await d.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, OWNER_EMAIL));
  if (found) return found.id;
  const [u] = await d.insert(schema.user).values({ name: "You", email: OWNER_EMAIL, emailVerified: true }).returning({ id: schema.user.id });
  return u.id;
}

// ── Routing ─────────────────────────────────────────────────────────────────

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Response | Promise<Response>;
type Compiled = { re: RegExp; keys: string[]; mod: Record<string, unknown> };

const compiled: Compiled[] = ROUTES.map(([pattern, mod]) => {
  const keys: string[] = [];
  const re = pattern.replace(/\[([^\]]+)\]/g, (_, k: string) => (keys.push(k), "([^/]+)"));
  return { re: new RegExp(`^${re}$`), keys, mod };
})
  // Static segments before dynamic ones: /api/v1/coach/chats before /api/v1/coach/chats/[id] never clash, but a
  // fixed path must win where both match.
  .sort((a, b) => a.keys.length - b.keys.length);

function route(path: string): { handler: (m: string) => Handler | undefined; params: Record<string, string> } | null {
  for (const c of compiled) {
    const m = c.re.exec(path);
    if (!m) continue;
    const params = Object.fromEntries(c.keys.map((k, i) => [k, m[i + 1]]));
    return { handler: (method) => c.mod[method] as Handler | undefined, params };
  }
  return null;
}

/** Engine-only routes: what a server does on its own web pages (Connect Google) the app does natively here. */
async function localRoute(req: Request, path: string): Promise<Response | null> {
  if (path === "/local/google/connect" && req.method === "POST") {
    const google = getConfig().google;
    if (!google || !db || userId === undefined) return Response.json({ error: "not_google" }, { status: 404 });
    const b = (await req.json().catch(() => null)) as { code?: string; codeVerifier?: string; redirectUri?: string } | null;
    if (!b?.code || !b.codeVerifier || !b.redirectUri) return Response.json({ error: "bad_request" }, { status: 400 });
    try {
      const previous = await connectedGoogleEmail(db, userId);
      const account = await exchangeCode(db, userId, { google, redirectUri: b.redirectUri, code: b.code, codeVerifier: b.codeVerifier });
      if (previous !== null && previous !== account.email) await forgetSyncedData(db, userId);
      await setGoogleAccount(db, userId, account);
      if (account.name) await db.update(schema.user).set({ name: account.name }).where(eq(schema.user.id, userId));
      changed = true;
      requestSync({ userId, force: true });
      return Response.json({ oauth: "connected", email: account.email });
    } catch (err) {
      console.error(`[oauth] connect failed: ${err instanceof GoogleError ? err.message : (err as Error)?.name}`);
      const code = err instanceof GoogleError ? err.code : "error";
      return Response.json({ error: code, oauth: code }, { status: 400 });
    }
  }
  if (path === "/local/google/scopes" && req.method === "GET") {
    // What Connect Google asks for: the server's own list, so the app never drifts from it.
    return Response.json({ scopes: [...LOGIN_SCOPES, ...SCOPES] });
  }
  if (path === "/local/status" && req.method === "GET") {
    return Response.json({ mode: getConfig().dataSource, userId, running: userId !== undefined && !!worker?.isRunning(userId) });
  }
  return null;
}

// ── The app's calls ─────────────────────────────────────────────────────────

type Incoming = { method: string; path: string; headers: [string, string][]; body: string | null };
type Outgoing = { status: number; headers: [string, string][]; body?: string; stream?: number };

const streams = new Map<number, ReadableStreamDefaultReader<Uint8Array>>();
let nextStream = 1;
const STREAMED = /text\/event-stream/;

async function handle(r: Incoming): Promise<Outgoing> {
  await booting;
  const url = new URL(r.path, ORIGIN);
  const init: RequestInit = { method: r.method, headers: r.headers };
  if (r.body !== null && r.method !== "GET" && r.method !== "HEAD") init.body = fromBase64(r.body) as BodyInit;
  // NextRequest (shims/next.ts) is a Request with nextUrl; route handlers take either.
  const { NextRequest } = await import("./shims/next");
  const req = new NextRequest(url, init);
  let res: Response;
  try {
    res = (await localRoute(req, url.pathname)) ?? (await dispatch(req, url.pathname));
  } catch (err) {
    console.error(`[engine] ${r.method} ${url.pathname} failed:`, err);
    res = Response.json({ error: "engine_error" }, { status: 500 });
  }
  if (r.method !== "GET" && r.method !== "HEAD") changed = true;
  const headers = [...res.headers] as [string, string][];
  if (res.body && STREAMED.test(res.headers.get("content-type") ?? "")) {
    const id = nextStream++;
    streams.set(id, res.body.getReader());
    return { status: res.status, headers, stream: id };
  }
  return { status: res.status, headers, body: toBase64(new Uint8Array(await res.arrayBuffer())) };
}

async function dispatch(req: Request, path: string): Promise<Response> {
  const found = route(path);
  if (!found) return Response.json({ error: "not_found" }, { status: 404 });
  const h = found.handler(req.method) ?? (req.method === "HEAD" ? found.handler("GET") : undefined);
  if (!h) return Response.json({ error: "method_not_allowed" }, { status: 405 });
  return h(req, { params: Promise.resolve(found.params) });
}

/** The next chunk of a streamed answer (the coach), or done. */
async function read(id: number): Promise<{ done: boolean; chunk?: string }> {
  const reader = streams.get(id);
  if (!reader) return { done: true };
  const r = await reader.read();
  if (r.done) {
    streams.delete(id);
    return { done: true };
  }
  return { done: false, chunk: toBase64(r.value) };
}

async function cancel(id: number) {
  await streams.get(id)?.cancel().catch(() => {});
  streams.delete(id);
}

/** The data directory, gzipped and base64, when something changed since the last one (else null). */
async function dump(force = false): Promise<string | null> {
  if (!pg || (!changed && !force)) return null;
  changed = false;
  const blob = await pg.dumpDataDir("gzip");
  return toBase64(new Uint8Array(await blob.arrayBuffer()));
}

const pulse = {
  boot(o: BootOptions) {
    return (booting ??= open(o).catch((err) => {
      booting = undefined;
      throw err;
    }));
  },
  handle,
  read,
  cancel,
  dump,
  version: process.env.ENGINE_VERSION ?? "dev",
};

(globalThis as typeof globalThis & { pulse?: typeof pulse }).pulse = pulse;
void post({ kind: "ready", version: pulse.version }).catch(() => {});

export { pulse };
