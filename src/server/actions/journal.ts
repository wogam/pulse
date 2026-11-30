"use server";
// Journal writes (KTD1): Server Actions validated with zod. Results are returned, not thrown, so a form can show them.
// Each checks the session, then runs the user-scoped write in ../writes/journal.ts (which the native API shares).
import { z } from "zod";
import { currentUser, SIGNED_OUT } from "../auth";
import { userCtx } from "../queries/common";
import { getBehaviours, getJournal } from "../queries/journal";
import { localDay } from "../time";
import type { BehavioursVM, JournalVM } from "../queries/types";
import { addCustomTagFor, saveBehavioursFor, saveEntryFor, saveNoteFor, type CustomTag, type Entry, type Note, type Selection } from "../writes/journal";
import { inDayRange } from "@/lib/url";

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

/** Upserts (or, with value null, deletes) one (day, tag) for today or a past day. Repeating it changes nothing. */
export async function saveJournalEntry(input: z.input<typeof Entry>): Promise<ActionResult> {
  const user = await currentUser();
  if (!user) return SIGNED_OUT;
  return saveEntryFor(user.userId, input);
}

/**
 * Read-only: the journal's behaviours, a day's answers and note, and the day strip. The sheet opens over any screen (`?checkin=1`,
 * spec §11 UX2), so it fetches what the Journal page would have passed it.
 */
export async function loadCheckIn(day: string): Promise<ActionResult<Pick<JournalVM, "tags" | "checkIn" | "strip">>> {
  const user = await currentUser();
  if (!user) return SIGNED_OUT;
  const r = z.iso.date().safeParse(day);
  if (!r.success) return { ok: false, error: "Invalid day" };
  const ctx = await userCtx(user.userId);
  if (!inDayRange(r.data, localDay(ctx.now, ctx.timeZone))) return { ok: false, error: "Invalid day" };
  // ponytail: getJournal also builds the strip, history and teaser the sheet drops; a lean query if it ever shows.
  const { tags, checkIn, strip } = await getJournal(r.data, ctx);
  return { ok: true, data: { tags, checkIn, strip } };
}

/** Sets (or, when blank, removes) a day's journal note. Notes feed no score, so nothing is recomputed. */
export async function saveJournalNote(input: z.input<typeof Note>): Promise<ActionResult> {
  const user = await currentUser();
  if (!user) return SIGNED_OUT;
  return saveNoteFor(user.userId, input);
}

/** Read-only: every behaviour the user has, hidden ones included, for Select Behaviors over the journal. */
export async function loadBehaviours(): Promise<ActionResult<BehavioursVM>> {
  const user = await currentUser();
  if (!user) return SIGNED_OUT;
  return { ok: true, data: await getBehaviours(await userCtx(user.userId)) };
}

/**
 * Select Behaviors' Save: the journal asks exactly `tags`. Catalogue behaviours not yet added are added; every other
 * behaviour is hidden, its past answers kept.
 */
export async function saveBehaviors(input: z.input<typeof Selection>): Promise<ActionResult> {
  const user = await currentUser();
  if (!user) return SIGNED_OUT;
  return saveBehavioursFor(user.userId, input);
}

/** Adds a custom tag; its key is the label as snake_case. Fails when that key already exists. */
export async function addCustomTag(input: z.input<typeof CustomTag>): Promise<ActionResult<{ tag: string }>> {
  const user = await currentUser();
  if (!user) return SIGNED_OUT;
  return addCustomTagFor(user.userId, input);
}
