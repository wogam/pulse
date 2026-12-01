// Settings for native clients: the data source and per-type sync status, the profile, the account, and the coach's
// setup when the account has the coach (never the key: only its last four characters), and whether it is an admin.
import type { NextRequest } from "next/server";
import { DEMO_EMAIL } from "@/server/auth";
import { connectedGoogleEmail } from "@/server/avatar";
import { providerOptions } from "@/server/coach/options";
import { coachAccess, coachSetup } from "@/server/coach/store";
import { getConfig } from "@/server/config";
import { getSettings } from "@/server/queries/settings";
import { appleSettingsOf } from "@/server/sources/apple/settings";
import { canAdmin } from "@/server/writes/admin";
import { json, session } from "../_lib";

export async function GET(req: NextRequest) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const { db, userId } = s.ctx;
  const [settings, googleEmail, access, apple, admin] = await Promise.all([
    getSettings(s.ctx),
    connectedGoogleEmail(db, userId),
    coachAccess(db, userId),
    appleSettingsOf(db, userId, s.ctx.mode),
    canAdmin(s.user),
  ]);
  const { email, name, username } = s.user;
  return json({
    ...settings,
    account: { email, name, username, demo: email === DEMO_EMAIL, googleEmail },
    google: getConfig().google != null,
    coach: access ? { ...(await coachSetup(db, userId)), providers: providerOptions() } : null,
    apple,
    // Whether Settings shows Admin (the /api/v1/admin routes check again themselves).
    admin,
  });
}
