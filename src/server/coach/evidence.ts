// A coach data tool's output as a card the native app can draw without knowing the tool: a title, rows in the shape
// the app already reads as `KeyStat`, and optional extras (Recovery / Sleep / Strain strip, a sparkline, zones, a
// note), plus the screen it is "Based on". The same choices as the web's `coach/Evidence.tsx` and `DayCard`, which
// keep drawing from the raw output. Pure: no I/O, so it can run on every saved chat as it is read.
import { clock, DAY, formatDay, rangeLabel, type TimeFormat } from "@/lib/format";
import type { CoachOutputs } from "./tools";

export type EvidenceNum = { value: number | null; reason: string | null; provisional: boolean };

export type EvidenceRow = {
  key: string;
  label: string;
  metric: EvidenceNum;
  unit: string | null;
  average: number | null;
  caption: string | null;
  format: "int" | "decimal1" | "signed1" | "duration";
  direction: "up" | "down" | "none";
  href: string | null;
};

export type NativeEvidence = {
  /** The card's title; null shows the "Based on" link alone. */
  title: string | null;
  rows: EvidenceRow[];
  /** get_day: the three scores and what moved Recovery most (top 3, at least a point either way). */
  day?: { recovery: EvidenceNum; sleep: EvidenceNum; strain: EvidenceNum; movers: { label: string; points: number }[] };
  /** get_trend: the period's daily values, for a sparkline. */
  points?: (number | null)[];
  /** get_activity: time in each heart-rate zone (`ZoneRow`s, as the Strain screen's), when the workout had heart rate. */
  zones?: { zone: number; label: string; min: number; max: number | null; seconds: number }[];
  zoneNote?: string | null;
  /** One line under the rows: the bedtime plan, "Showing 5 of 12", a caution. */
  note?: string | null;
  /** The screen this came from: the label after "Based on", and its web route. */
  link: { label: string; href: string };
};

export type EvidenceOptions = { timeZone: string; timeFormat: TimeFormat };

type Num = { value: number | null; reason?: string | null; provisional?: boolean };

const metric = (m: Num): EvidenceNum => ({ value: m.value, reason: m.value === null ? m.reason ?? "no_data" : null, provisional: m.provisional ?? false });

const row = (key: string, label: string, m: Num, o: Partial<Omit<EvidenceRow, "key" | "label" | "metric">> = {}): EvidenceRow => ({
  key,
  label,
  metric: metric(m),
  unit: o.unit ?? null,
  average: o.average ?? null,
  caption: o.caption ?? null,
  format: o.format ?? "decimal1",
  direction: o.direction ?? "none",
  href: o.href ?? null,
});

const day = (d: string) => formatDay(d, DAY.short);
const link = (label: string, href: string) => ({ label, href });

export function evidenceOf(name: string, output: unknown, opts: EvidenceOptions): NativeEvidence | null {
  if (!output || typeof output !== "object") return null;
  switch (name) {
    case "get_day": {
      const d = output as CoachOutputs["get_day"];
      const movers = d.recovery.contributors
        .filter((c): c is typeof c & { points: number } => c.points !== null && Math.abs(c.points) >= 1)
        .sort((a, b) => Math.abs(b.points) - Math.abs(a.points))
        .slice(0, 3)
        .map((c) => ({ label: c.label, points: c.points }));
      return {
        title: null,
        rows: [],
        day: { recovery: metric(d.recovery), sleep: metric(d.sleep.performance), strain: metric(d.strain), movers },
        link: link(`Recovery, Sleep and Strain · ${day(d.day)}`, `/recovery?d=${d.day}`),
      };
    }
    case "get_trend": {
      const d = output as CoachOutputs["get_trend"];
      const range = rangeLabel(d.start, d.end);
      const href = `/trend/${encodeURIComponent(d.key)}?d=${d.end}`;
      if (!d.points || !d.previous) return { title: null, rows: [], link: link("Trends", "/trends") };
      const minutes = d.unit === "min";
      return {
        title: `${d.metric} · ${range}`,
        rows: [row("average", "Period average", d.average, { unit: d.unit, format: minutes ? "duration" : "decimal1", average: d.previous.average.value, caption: `${d.observedDays} of ${d.calendarDays} days measured` })],
        points: d.points.map((p) => p.value),
        note: d.previous.average.value === null ? null : "Compared with the period before.",
        link: link(`${d.metric} · ${range}`, href),
      };
    }
    case "get_sleep": {
      const d = output as CoachOutputs["get_sleep"];
      const debt = d.details.find((v) => v.key === "debt");
      const rows = [
        row("asleep", "Time asleep", d.asleepMinutes, { unit: "min", format: "duration" }),
        ...d.summary
          .filter((v) => v.key === "efficiency" || v.key === "consistency")
          .map((v) => row(v.key, v.label, v, { unit: v.unit, format: "int", average: v.baseline, direction: "up" })),
        ...(debt ? [row("debt", "Sleep debt", debt, { unit: "min", format: "duration", direction: "down" })] : []),
      ];
      const p = d.planner.value;
      const time = (ms: number) => clock(ms, d.timeZone ?? opts.timeZone, opts.timeFormat);
      const note = p ? `For a ${time(p.wakeAt)} wake-up, ${p.plans.map((v) => `${v.label.toLowerCase()}: ${time(v.bedtimeAt)}`).join("; ")}. These are planned bedtimes.` : null;
      return { title: `Sleep · ${day(d.day)}`, rows, note, link: link(`Sleep and bedtime planner · ${day(d.day)}`, `/sleep?d=${d.day}`) };
    }
    case "get_activities": {
      const d = output as CoachOutputs["get_activities"];
      const range = rangeLabel(d.start, d.end);
      if (!d.workouts) return { title: null, rows: [], link: link("Workouts", "/activities") };
      return {
        title: `Workouts · ${range}`,
        rows: d.workouts.slice(0, 5).map((v, i) => row(`workout-${i}`, v.name, v.strain, { caption: `${day(v.day)} · ${v.minutes} min · Strain`, href: `/activity/${encodeURIComponent(v.id)}` })),
        note: !d.workouts.length ? "No workouts recorded in this period." : d.total > 5 ? `Showing 5 of ${d.total} recorded workouts.` : null,
        link: link(`Recorded workouts · ${range}`, "/activities"),
      };
    }
    case "get_activity": {
      const d = output as CoachOutputs["get_activity"];
      const a = d.workout;
      if (!a) return { title: null, rows: [], note: "That workout is unavailable.", link: link("Workouts", "/activities") };
      return {
        title: `${a.name} · ${day(a.day)}`,
        rows: [
          row("strain", "Activity strain", a.strain),
          ...a.stats.slice(0, 3).map((v, i) => row(`stat-${i}`, v.label, v, { unit: v.unit, average: v.baseline })),
        ],
        ...(a.zones.value && { zones: a.zones.value.map(({ zone, label, min, max, seconds }) => ({ zone, label, min, max, seconds })) }),
        zoneNote: a.zoneNote ?? null,
        link: link(`${a.name} · ${day(a.day)}`, `/activity/${encodeURIComponent(a.id)}`),
      };
    }
    case "get_journal_impacts": {
      const d = output as CoachOutputs["get_journal_impacts"];
      const effects = d.effects.slice(0, 3);
      const interval = effects
        .filter((v) => v.confidenceInterval)
        .map((v) => `${v.behaviour}: 90% interval ${v.confidenceInterval!.map((n) => n.toFixed(1)).join(" to ")} ${d.unit}${v.effect === "none" ? ", no clear association" : ""}`);
      return {
        title: `Habit associations · ${d.outcome === "hrv" ? "HRV" : d.outcome[0].toUpperCase() + d.outcome.slice(1)}`,
        rows: effects.map((v, i) => row(`effect-${i}`, v.behaviour, { value: v.delta }, { unit: d.unit, format: "signed1", caption: `${v.yesDays} days with, ${v.noDays} without` })),
        note: effects.length ? ["Differences in next-day averages, not proof of cause.", ...interval].join(" ") : "Not enough check-ins to compare habits yet.",
        link: link("Behaviour insights", "/journal/insights"),
      };
    }
    case "get_health": {
      const d = output as CoachOutputs["get_health"];
      return {
        title: `Health Monitor · ${day(d.day)}`,
        rows: d.vitals.map((v, i) => row(`vital-${i}`, v.vital, v, { unit: v.unit, caption: v.status.replaceAll("_", " ") })),
        link: link(`Health Monitor · ${day(d.day)}`, `/health/monitor?d=${d.day}`),
      };
    }
    case "get_report": {
      const d = output as CoachOutputs["get_report"];
      if (!("scores" in d) || !d.scores) return { title: null, rows: [], note: "No report available yet.", link: link("Reports", "/reports") };
      const range = rangeLabel(d.start, d.end);
      return {
        title: `Report · ${range}${d.partial ? " · Partial" : ""}`,
        rows: d.scores.map((v, i) => row(`score-${i}`, v.score, v)),
        link: link(`Report · ${range}`, d.period ? `/reports/${encodeURIComponent(d.period)}` : "/reports"),
      };
    }
    case "get_profile":
      return { title: null, rows: [], link: link("Your profile", "/settings?s=account") };
    default:
      return null;
  }
}
