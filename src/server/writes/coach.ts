// The coach's settings for one user: consent, the provider and key (tested before it is saved), the user's notes and
// brief time, and deleting chats. Shared by the web's Server Actions (actions/coach.ts) and the native API; not a
// "use server" module, since it takes a user id. Each write that needs coach access checks it here.
import { generateText } from "ai";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "../actions/journal";
import { MAX_NOTES } from "../coach/instructions";
import { providerOf } from "../coach/providers";
import { coachAccess, deleteAllChats, deleteChat, modelFor, removeProvider, saveProvider, setConsent, setPreferences } from "../coach/store";
import { getConfig } from "../config";
import { getDb } from "../db";

export const NO_ACCESS = { ok: false as const, error: "Coach isn’t turned on for your account." };
const DONE = { ok: true as const, data: undefined };

const revalidate = (...paths: string[]) => paths.forEach((p) => revalidatePath(p));

export async function setConsentFor(userId: number, on: boolean): Promise<ActionResult> {
  if (!(await coachAccess(getDb(), userId))) return NO_ACCESS;
  await setConsent(getDb(), userId, on === true);
  revalidate("/coach", "/settings");
  return DONE;
}

export const Provider = z.object({
  provider: z.string().max(32),
  model: z.string().trim().min(1, "Enter a model.").max(120).regex(/^[\w.:/@-]+$/, "That model id has characters no provider uses."),
  apiKey: z.string().trim().min(8, "That key looks too short.").max(500).nullable(),
});

/** Saves the provider and key after one tiny test request works, so a bad key is never stored. */
export async function saveProviderFor(userId: number, input: z.input<typeof Provider>): Promise<ActionResult> {
  if (!(await coachAccess(getDb(), userId))) return NO_ACCESS;
  const r = Provider.safeParse(input);
  if (!r.success) return { ok: false, error: r.error.issues[0].message };
  const { provider, model } = r.data;
  const cfg = getConfig();
  const keyless = (provider === "local" && !!cfg.coachLocal) || (provider === "mock" && cfg.coachMock);
  if (!keyless && !providerOf(provider)) return { ok: false, error: "Pick a provider." };
  const apiKey = keyless ? null : r.data.apiKey;
  if (!keyless && !apiKey) return { ok: false, error: "Paste your API key." };
  if (apiKey && !cfg.authSecret) return { ok: false, error: "This server has no BETTER_AUTH_SECRET, so it can’t store keys safely. Ask whoever runs it." };
  const usedModel = provider === "local" ? cfg.coachLocal!.model : model;
  const m = modelFor(provider, usedModel, apiKey);
  if (!m) return { ok: false, error: "Pick a provider." };
  try {
    await generateText({ model: m, prompt: "Reply with OK.", maxOutputTokens: 5, maxRetries: 0, abortSignal: AbortSignal.timeout(20_000) });
  } catch (e) {
    console.warn(`[coach] key test failed for ${provider}: ${e instanceof Error ? e.name : "error"}`);
    return { ok: false, error: "That didn’t work: check the key and the model id, and that your account has credit." };
  }
  await saveProvider(getDb(), userId, provider, usedModel, apiKey);
  revalidate("/coach", "/settings");
  return DONE;
}

export async function removeProviderFor(userId: number): Promise<ActionResult> {
  await removeProvider(getDb(), userId);
  revalidate("/settings");
  return DONE;
}

export const Preferences = z.object({
  instructions: z.string().max(MAX_NOTES, `Keep it under ${MAX_NOTES} characters.`).nullable().optional(),
  briefMinute: z.number().int().min(0).max(1439).nullable().optional(),
});

/** The user's own notes for the coach and the morning-brief time; only the fields sent change. */
export async function setPreferencesFor(userId: number, input: z.input<typeof Preferences>): Promise<ActionResult> {
  if (!(await coachAccess(getDb(), userId))) return NO_ACCESS;
  const r = Preferences.safeParse(input);
  if (!r.success) return { ok: false, error: r.error.issues[0].message };
  const { instructions, briefMinute } = r.data;
  await setPreferences(getDb(), userId, {
    ...(instructions !== undefined && { instructions: instructions?.trim() || null }),
    ...(briefMinute !== undefined && { briefMinute }),
  });
  revalidate("/settings");
  return DONE;
}

export async function deleteChatFor(userId: number, id: string): Promise<ActionResult> {
  await deleteChat(getDb(), userId, String(id));
  revalidate("/coach");
  return DONE;
}

export async function deleteAllChatsFor(userId: number): Promise<ActionResult> {
  await deleteAllChats(getDb(), userId);
  revalidate("/coach");
  return DONE;
}
