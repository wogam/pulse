// The read-only JSON API for native clients (/api/v1/*): the session check, the user's query context and the day,
// shared by every handler. Each view model is the one the matching page renders, as JSON.
import type { NextRequest } from "next/server";
import { requestUser, type SessionUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { ctxOf, dayOf, type QueryCtx } from "@/server/queries/common";

const NO_STORE = { "cache-control": "no-store" };

export const apiError = (status: number, error: string) => Response.json({ error }, { status, headers: NO_STORE });

/** Map → object, Set → array (Dates already serialise as ISO strings), so a view model never loses data as JSON. */
function plain(_key: string, v: unknown) {
  if (v instanceof Map) return Object.fromEntries(v);
  if (v instanceof Set) return [...v];
  return v;
}

/** A view model as an uncached JSON response. */
export const json = (vm: unknown) => new Response(JSON.stringify(vm, plain), { headers: { ...NO_STORE, "content-type": "application/json" } });

type Session = { user: SessionUser; ctx: QueryCtx };

/**
 * The signed-in user and their query context, or the error response to send: 401 `signed_out` without a session,
 * 409 `profile_missing` before onboarding (the client sends the person to the web onboarding).
 */
export async function session(req: NextRequest): Promise<Session | Response> {
  const user = await requestUser(req);
  if (!user) return apiError(401, "signed_out");
  try {
    return { user, ctx: await ctxOf(getDb(), user.userId) };
  } catch (e) {
    if (e instanceof Error && e.message === "profile_missing") return apiError(409, "profile_missing");
    throw e;
  }
}

/**
 * A GET handler for a day screen: `?d=YYYY-MM-DD` in the user's time zone, today when missing or invalid (future,
 * unparsable, too old), as the pages do without the redirect.
 */
export function dayRoute<T>(query: (day: string, ctx: QueryCtx) => Promise<T>) {
  return async function GET(req: NextRequest) {
    const s = await session(req);
    if (s instanceof Response) return s;
    const { d } = dayOf(s.ctx, req.nextUrl.searchParams.get("d"));
    return json(await query(d, s.ctx));
  };
}

/** 404 for an unknown id, key or period. */
export const notFound = () => apiError(404, "not_found");

/** A GET handler for a screen with no day: the query gets the user's context only. */
export function ctxRoute<T>(query: (ctx: QueryCtx) => Promise<T>) {
  return async function GET(req: NextRequest) {
    const s = await session(req);
    if (s instanceof Response) return s;
    return json(await query(s.ctx));
  };
}

/** The `[param]` of a dynamic route, as Next hands it to the handler, decoded. */
export type Params<K extends string> = { params: Promise<Record<K, string>> };
export const param = async <K extends string>(ctx: Params<K>, key: K) => decodeURIComponent((await ctx.params)[key]);

// ── Writes ───────────────────────────────────────────────────────────────────

type Result<T> = { ok: true; data: T } | { ok: false; error: string; fields?: unknown };

/**
 * A write's result as a response: 200 with its data (`{}` when it has none), or 400 with `error` (the sentence the web
 * form would show) and, for a form, `fields`. The coach's "not turned on" answers 403.
 */
export function result<T>(r: Result<T>): Response {
  if (r.ok) return json(r.data ?? {});
  const status = r.error === "Coach isn’t turned on for your account." ? 403 : 400;
  return Response.json({ error: r.error, ...("fields" in r && r.fields ? { fields: r.fields } : {}) }, { status, headers: NO_STORE });
}

/** The request's JSON body, or undefined when it has none or it isn't JSON (the write's own validation answers). */
export const body = (req: Request): Promise<unknown> => req.json().catch(() => undefined);

/** A write handler: the session, then `run` with the user's id, the JSON body and the context, its result as JSON. */
export function writeRoute<T, P = unknown>(run: (userId: number, body: unknown, s: Session & { params: P }) => Promise<Result<T>>) {
  return async function handler(req: NextRequest, route?: { params: Promise<P> }) {
    const s = await session(req);
    if (s instanceof Response) return s;
    return result(await run(s.user.userId, await body(req), { ...s, params: (await route?.params) as P }));
  };
}
