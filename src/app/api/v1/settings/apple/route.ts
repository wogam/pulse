import { getDb } from "@/server/db";
import { setAppleSettings } from "@/server/sources/apple/settings";
import { requestSync } from "@/server/worker";
import { writeRoute } from "../../_lib";

/**
 * Settings › Apple Health: `forwardToGoogle` (water, food, weight and body fat from Apple Health also saved to Google
 * Health) and `prefer` (each daily metric's preferred source, `apple` or `fitbit`). Either or both. Answers `{}`.
 */
export const PUT = writeRoute(async (userId, body) => {
  const r = await setAppleSettings(getDb(), userId, body);
  if (!r.ok) return r;
  if (r.data.days.length) requestSync({ userId, force: true, pull: false });
  return { ok: true, data: {} };
});
