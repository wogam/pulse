import type { NextRequest } from "next/server";
import { listChats } from "@/server/coach/store";
import { getYourData } from "@/server/queries/settings";
import { json, session } from "../_lib";

/** Your data `/more/data`: what each export holds, and whether there are coach chats to export, as JSON. */
export async function GET(req: NextRequest) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const [vm, chats] = await Promise.all([getYourData(s.ctx), listChats(s.ctx.db, s.user.userId)]);
  return json({ ...vm, coach: chats.chats.length > 0 });
}
