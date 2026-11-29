// The check-in sheet for native clients. GET `?d=`: the day's questions (each with its follow-up slider, if any), the
// saved answers and note, the day strip and the journal's sections. PUT: save the changed answers and the note at once.
import { z } from "zod";
import { behavior, JOURNAL_SECTIONS } from "@/lib/behaviors";
import { getJournal } from "@/server/queries/journal";
import { saveEntryFor, saveNoteFor } from "@/server/writes/journal";
import { dayRoute, writeRoute } from "../../_lib";

export const GET = dayRoute(async (day, ctx) => {
  const { today, tags, checkIn, strip } = await getJournal(day, ctx);
  return { day, today, sections: JOURNAL_SECTIONS, tags: tags.map((t) => ({ ...t, followUp: behavior(t.tag)?.followUp ?? null })), checkIn, strip };
});

const CheckIn = z.object({
  day: z.iso.date(),
  /** Only the answers that changed: a value of null clears one. */
  entries: z.array(z.object({ tag: z.string(), value: z.boolean().nullable(), detail: z.number().nullable().optional() })).max(200),
  /** Omitted: the note is left as it is. */
  note: z.string().optional(),
});

/** Each answer is its own upsert, as the web sheet sends them; the first refusal stops the rest and is the answer. */
export const PUT = writeRoute(async (userId, input) => {
  const r = CheckIn.safeParse(input);
  if (!r.success) return { ok: false, error: r.error.issues[0].message };
  const { day, entries, note } = r.data;
  for (const e of entries) {
    const saved = await saveEntryFor(userId, { day, ...e });
    if (!saved.ok) return saved;
  }
  if (note !== undefined) return saveNoteFor(userId, { day, text: note });
  return { ok: true, data: undefined };
});
