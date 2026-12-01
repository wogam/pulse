import type { NextRequest } from "next/server";
import { coachTexts, DEFAULTS, maxFor, PLACEHOLDERS, textHistory, TOOL_DOCS } from "@/server/coach/texts";
import { saveCoachTextFor } from "@/server/writes/admin";
import { body, json, result } from "../../_lib";
import { adminSession } from "../_admin";

/** The coach's prose texts, above the tools (as the web's /admin/coach). */
const PROSE = [
  { key: "instructions", label: "Instructions", description: "Keep the safety rules: no numbers without a tool, honest missing data, not medical advice." },
  { key: "summary_instructions", label: "Conversation summaries", description: "Preserve user preferences and earlier decisions. Measurements must be fetched fresh." },
  { key: "workout_glance", label: "Workout glance", description: "The one-line take on a workout, shown on its screen. The workout's numbers are added after it." },
];

/**
 * Admin › AI coach: every editable piece of the coach's wording with its current text, default, limit and saved
 * versions (newest first). Prose first, then each tool with its description and its parameters' descriptions.
 */
export async function GET(req: NextRequest) {
  const s = await adminSession(req);
  if (s instanceof Response) return s;
  const { db } = s.ctx;
  const [t, history] = await Promise.all([coachTexts(db), textHistory(db)]);
  const field = (key: string, label: string, type: string | null = null) => ({
    key,
    label,
    type,
    current: t(key),
    def: DEFAULTS[key] ?? "",
    max: maxFor(key),
    versions: history.filter((v) => v.key === key).map((v) => ({ id: v.id, body: v.body, createdAt: v.createdAt, by: v.by })),
  });
  return json({
    placeholders: Object.keys(PLACEHOLDERS),
    prose: PROSE.map((p) => ({ ...field(p.key, p.label), description: p.description })),
    tools: Object.entries(TOOL_DOCS).map(([name, doc]) => ({
      name,
      description: field(`tool.${name}`, "Description"),
      params: Object.entries(doc.params).map(([p, v]) => field(`tool.${name}.${p}`, p, v.type)),
    })),
  });
}

/** Saves a new version of one text: `{ key, body }`. Restore and reset send the old or default text. */
export async function PUT(req: NextRequest) {
  const s = await adminSession(req);
  if (s instanceof Response) return s;
  const b = ((await body(req)) ?? {}) as { key?: unknown; body?: unknown };
  return result(await saveCoachTextFor(s.user, b.key, b.body));
}
