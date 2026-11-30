"use server";
// Logging from Pulse (spec §11 LG1): session-checked here, validated and written in ../logging.ts.
import { currentUser, SIGNED_OUT } from "../auth";
import { deleteLogFor, logFor, type LogInput } from "../logging";
import type { ActionResult } from "./journal";

export type { LogInput };

/** Logs water, food, weight (and body fat), mood, symptoms, or (female profiles) a period or ovulation test. */
export async function logEntry(input: LogInput): Promise<ActionResult<{ demo: boolean }>> {
  const user = await currentUser();
  if (!user) return SIGNED_OUT;
  return logFor(user.userId, input);
}

/** Deletes a logged entry here and, when it was written there, at Google. */
export async function deleteLogEntry(input: { id: string }): Promise<ActionResult> {
  const user = await currentUser();
  if (!user) return SIGNED_OUT;
  return deleteLogFor(user.userId, input);
}
