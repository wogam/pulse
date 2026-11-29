import { setConsentFor } from "@/server/writes/coach";
import { writeRoute } from "../../_lib";

/** `{ on }`: agree to (or withdraw from) sending health data to the user's AI provider. */
export const PUT = writeRoute((userId, input) => setConsentFor(userId, (input as { on?: unknown } | undefined)?.on === true));
