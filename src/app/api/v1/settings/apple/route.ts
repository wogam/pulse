import { z } from "zod";
import { getDb } from "@/server/db";
import { appleSettings } from "@/server/db/schema";
import { writeRoute } from "../../_lib";

const Input = z.object({ forwardToGoogle: z.boolean() });

/** Settings › Apple Health: whether water, food, weight and body fat from Apple Health are also saved to Google Health. */
export const PUT = writeRoute(async (userId, body) => {
  const r = Input.safeParse(body);
  if (!r.success) return { ok: false, error: "forwardToGoogle must be true or false" };
  await getDb()
    .insert(appleSettings)
    .values({ userId, forwardToGoogle: r.data.forwardToGoogle })
    .onConflictDoUpdate({ target: appleSettings.userId, set: { forwardToGoogle: r.data.forwardToGoogle } });
  return { ok: true, data: {} };
});
