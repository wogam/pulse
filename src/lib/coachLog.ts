// A coach log tool call as the log list would show it (title, detail, when): shared by the web's confirmation card
// (coach/LogConfirm.tsx) and the native API's chat view (api/v1/coach/chats/[id]).
import { describeEntry, type LogToolName, type LogType } from "./log"

export type LogToolInput = Record<string, unknown> & { at?: string }

const ENTRY: Record<LogToolName, (i: LogToolInput) => [LogType, unknown]> = {
  log_water: (i) => ["hydration-log", { ml: i.ml }],
  log_food: (i) => ["nutrition-log", { name: i.name || null, meal: i.meal, kcal: i.kcal, protein: i.protein ?? null, carbs: i.carbs ?? null, fat: i.fat ?? null }],
  log_weight: (i) => ["weight", { kg: i.kg }],
  log_mood: (i) => ["moods", { moods: i.moods ?? [], valence: i.valence ?? null }],
  log_symptoms: (i) => ["symptoms", { symptoms: i.symptoms ?? [] }],
  log_period: (i) => ["menstrual-period", { start: i.start, end: i.end, flow: i.flow ?? null }],
  log_ovulation: (i) => ["ovulation-test", { result: i.result }],
}

/** The entry as the log list would show it, plus when. */
export function logPreview(name: LogToolName, input: LogToolInput): { title: string; detail: string; when: string } {
  const [type, data] = ENTRY[name](input)
  const d = describeEntry(type, data)
  const fat = name === "log_weight" && typeof input.fatPct === "number" ? `, ${input.fatPct}% body fat` : ""
  const when = name === "log_period" ? `${input.start} to ${input.end}` : input.at ? input.at.replace("T", " at ") : "Now"
  return { title: d.title, detail: d.detail + fat, when }
}


/** What the coach is doing while a data tool runs, by tool name. */
export const TOOL_RUNNING: Record<string, string> = {
  get_day: "Looking at your day…",
  get_sleep: "Reading your sleep and bedtime plan…",
  get_activity: "Checking workout intensity…",
  get_trend: "Checking your trends…",
  get_activities: "Looking at your workouts…",
  get_journal_impacts: "Reading your journal…",
  get_health: "Checking your Health Monitor…",
  get_report: "Reading your report…",
  get_profile: "Checking your profile…",
}
