import { saveProfileFor } from "@/server/writes/settings";
import { writeRoute } from "../../_lib";

/**
 * Settings › Profile: `{ birthDate, sex, maxHr, heightCm, timeZone, timeFormat }` (maxHr and heightCm null for
 * estimated / from Google). A refusal carries `fields`, each field's message, as the web form shows them.
 */
export const PUT = writeRoute((userId, input) => saveProfileFor(userId, input));
