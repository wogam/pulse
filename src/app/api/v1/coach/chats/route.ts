// The coach's chat list for native clients. GET `?u=<updatedAt>&i=<id>`: the page after that chat (Show older chats).
// DELETE: every chat.
import { z } from "zod";
import { groupChats, listChats } from "@/server/coach/store";
import { deleteAllChatsFor } from "@/server/writes/coach";
import { apiError, json, session, writeRoute } from "../../_lib";
import type { NextRequest } from "next/server";

const Cursor = z.object({ updatedAt: z.coerce.number().int().nonnegative(), id: z.string().min(1).max(64) });

export async function GET(req: NextRequest) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const q = req.nextUrl.searchParams;
  const c = q.has("u") ? Cursor.safeParse({ updatedAt: q.get("u"), id: q.get("i") }) : null;
  if (c && !c.success) return apiError(400, "bad_cursor");
  const { db, userId, now, timeZone } = s.ctx;
  const { chats, next } = await listChats(db, userId, c?.data);
  return json({ groups: groupChats(chats, now, timeZone), next });
}

export const DELETE = writeRoute((userId) => deleteAllChatsFor(userId));
