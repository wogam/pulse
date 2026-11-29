"use server";
// The coach's Server Actions: consent, the user's provider and key (tested before it is saved), and deleting chats.
// Each checks the session, then runs the user-scoped write in ../writes/coach.ts (which the native API shares).
import { z } from "zod";
import { currentUser, SIGNED_OUT } from "../auth";
import { groupChats, listChats, type ChatCursor, type ChatGroup } from "../coach/store";
import { ctxOf } from "../queries/common";
import { getDb } from "../db";
import { deleteAllChatsFor, deleteChatFor, removeProviderFor, saveProviderFor, setConsentFor, setPreferencesFor, type Preferences, type Provider } from "../writes/coach";
import type { ActionResult } from "./journal";

export async function setConsentAction(on: boolean): Promise<ActionResult> {
  const me = await currentUser();
  if (!me) return SIGNED_OUT;
  return setConsentFor(me.userId, on);
}

/** Saves the provider and key after one tiny test request works, so a bad key is never stored. */
export async function saveProviderAction(input: z.input<typeof Provider>): Promise<ActionResult> {
  const me = await currentUser();
  if (!me) return SIGNED_OUT;
  return saveProviderFor(me.userId, input);
}

export async function removeProviderAction(): Promise<ActionResult> {
  const me = await currentUser();
  if (!me) return SIGNED_OUT;
  return removeProviderFor(me.userId);
}

/** The user's own notes for the coach and the morning-brief time; only the fields sent change. */
export async function setPreferencesAction(input: z.input<typeof Preferences>): Promise<ActionResult> {
  const me = await currentUser();
  if (!me) return SIGNED_OUT;
  return setPreferencesFor(me.userId, input);
}

const Cursor = z.object({ updatedAt: z.number().int().nonnegative(), id: z.string().max(64) });

/** The next page of chats after `cursor`, grouped by recency in the user's time zone. */
export async function moreChatsAction(cursor: z.input<typeof Cursor>): Promise<ActionResult<{ groups: ChatGroup[]; next: ChatCursor | null }>> {
  const me = await currentUser();
  if (!me) return SIGNED_OUT;
  const c = Cursor.safeParse(cursor);
  if (!c.success) return { ok: false, error: "Couldn’t load older chats." };
  const db = getDb();
  const ctx = await ctxOf(db, me.userId).catch(() => null);
  if (!ctx) return { ok: false, error: "Couldn’t load older chats." };
  const { chats, next } = await listChats(db, me.userId, c.data);
  return { ok: true, data: { groups: groupChats(chats, ctx.now, ctx.timeZone), next } };
}

export async function deleteChatAction(id: string): Promise<ActionResult> {
  const me = await currentUser();
  if (!me) return SIGNED_OUT;
  return deleteChatFor(me.userId, id);
}

export async function deleteAllChatsAction(): Promise<ActionResult> {
  const me = await currentUser();
  if (!me) return SIGNED_OUT;
  return deleteAllChatsFor(me.userId);
}
