// The coach for native clients: whether this account has it and where its setup stands, the suggested first questions
// and the first page of chats. Chat turns and log answers go to POST /api/coach, as the web chat sends them.
import { coachAccess, coachSetup, groupChats, listChats } from "@/server/coach/store";
import { coachSuggestions } from "@/server/coach/suggestions";
import { providerOptions } from "@/server/coach/options";
import { ctxRoute } from "../_lib";

export const GET = ctxRoute(async (ctx) => {
  const { db, userId, now, timeZone } = ctx;
  if (!(await coachAccess(db, userId))) return { access: false };
  const [setup, { chats, next }, suggestions] = await Promise.all([coachSetup(db, userId), listChats(db, userId), coachSuggestions(ctx)]);
  return { access: true, ...setup, providers: providerOptions(), suggestions, groups: groupChats(chats, now, timeZone), next };
});
