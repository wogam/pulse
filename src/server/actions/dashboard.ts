"use server";
// Home's My Dashboard (spec §11 CD1): which metrics it shows, in which order. Written in ../writes/dashboard.ts.
import type { z } from "zod";
import { currentUser, SIGNED_OUT } from "../auth";
import { saveDashboardFor, type Dashboard } from "../writes/dashboard";
import type { ActionResult } from "./journal";

/** Saves the chosen metrics in order. The default list is stored as no rows, so a later default change reaches it. */
export async function saveDashboard(input: z.input<typeof Dashboard>): Promise<ActionResult> {
  const user = await currentUser();
  if (!user) return SIGNED_OUT;
  return saveDashboardFor(user.userId, input);
}
