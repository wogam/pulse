import { setPreferencesFor, type Preferences } from "@/server/writes/coach";
import type { z } from "zod";
import { writeRoute } from "../../_lib";

/** `{ instructions?, briefMinute? }`: the user's notes for the coach and the morning-brief time; only fields sent change. */
export const PUT = writeRoute((userId, input) => setPreferencesFor(userId, (input ?? {}) as z.input<typeof Preferences>));
