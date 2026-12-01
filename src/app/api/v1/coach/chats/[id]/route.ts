// One coach chat for native clients. GET: its messages as the app draws them (coach/native.ts), data cards in the
// user's time format; 404 for a chat this
// user doesn't have. DELETE: delete it.
import type { NextRequest } from "next/server";
import { nativeChat } from "@/server/coach/native";
import { loadChat } from "@/server/coach/store";
import { deleteChatFor } from "@/server/writes/coach";
import { json, notFound, param, session, writeRoute, type Params } from "../../../_lib";

export async function GET(req: NextRequest, route: Params<"id">) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const id = await param(route, "id");
  const saved = /^[\w-]{8,64}$/.test(id) ? await loadChat(s.ctx.db, s.ctx.userId, id) : null;
  return saved ? json({ id, messages: nativeChat(saved, { timeZone: s.ctx.timeZone, timeFormat: s.ctx.profile.timeFormat }) }) : notFound();
}

export const DELETE = writeRoute<undefined, { id: string }>((userId, _, s) => deleteChatFor(userId, s.params.id));
