// The coach's data cards for the native app: each tool's output as the card the web's Evidence draws, and the saved
// chat carrying them on finished data lookups only.
import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import { evidenceOf } from "./evidence";
import { nativeChat } from "./native";

const opts = { timeZone: "UTC", timeFormat: "24" as const };
const n = (value: number | null, reason: string | null = null) => ({ value, reason: value === null ? reason ?? "no_data" : null, provisional: false });

describe("evidenceOf", () => {
  it("get_day: the three scores and the top three movers of at least a point", () => {
    const e = evidenceOf("get_day", {
      day: "2026-11-30",
      recovery: { ...n(72), contributors: [{ label: "HRV", points: 6.2 }, { label: "RHR", points: -0.4 }, { label: "Sleep", points: -3 }, { label: "Resp", points: 1 }, { label: "Temp", points: 2 }, { label: "None", points: null }] },
      sleep: { performance: n(88) },
      strain: n(9.4),
    }, opts);
    expect(e).toEqual({
      title: null,
      rows: [],
      day: { recovery: n(72), sleep: n(88), strain: n(9.4), movers: [{ label: "HRV", points: 6.2 }, { label: "Sleep", points: -3 }, { label: "Temp", points: 2 }] },
      link: { label: "Recovery, Sleep and Strain · Mon, Nov 30", href: "/recovery?d=2026-11-30" },
    });
  });

  it("get_trend: the period average against the previous one, and its daily points", () => {
    const e = evidenceOf("get_trend", {
      metric: "HRV", key: "hrv", unit: "ms", start: "2026-11-17", end: "2026-11-30", calendarDays: 14, observedDays: 12,
      average: n(61.4), previous: { average: n(58.2) }, points: [{ value: 60 }, { value: null }, { value: 63 }],
    }, opts)!;
    expect(e.title).toBe("HRV · Nov 17 - Nov 30");
    expect(e.rows).toEqual([{ key: "average", label: "Period average", metric: n(61.4), unit: "ms", average: 58.2, caption: "12 of 14 days measured", format: "decimal1", direction: "none", href: null }]);
    expect(e.points).toEqual([60, null, 63]);
    expect(e.link).toEqual({ label: "HRV · Nov 17 - Nov 30", href: "/trend/hrv?d=2026-11-30" });
  });

  it("get_sleep: time asleep, efficiency and consistency, debt, and the bedtime plan in the user's clock", () => {
    const e = evidenceOf("get_sleep", {
      day: "2026-11-30", timeZone: "UTC", asleepMinutes: n(431),
      summary: [{ key: "efficiency", label: "Efficiency", unit: "%", ...n(91), baseline: 89 }, { key: "rem", label: "REM", unit: "min", ...n(90), baseline: 80 }],
      details: [{ key: "debt", label: "Debt", unit: "min", ...n(25), baseline: null }],
      planner: { value: { wakeAt: Date.UTC(2026, 11, 1, 6, 30), plans: [{ label: "Peak", bedtimeAt: Date.UTC(2026, 10, 30, 21, 45) }] } },
    }, { timeZone: "UTC", timeFormat: "12" })!;
    expect(e.title).toBe("Sleep · Mon, Nov 30");
    expect(e.rows.map((r) => [r.key, r.format, r.direction])).toEqual([["asleep", "duration", "none"], ["efficiency", "int", "up"], ["debt", "duration", "down"]]);
    expect(e.note).toBe("For a 6:30 AM wake-up, peak: 9:45 PM. These are planned bedtimes.");
    expect(e.link.href).toBe("/sleep?d=2026-11-30");
  });

  it("get_activities: five workouts at most, each opening its activity", () => {
    const workouts = Array.from({ length: 7 }, (_, i) => ({ id: `w${i}`, day: "2026-11-29", name: "Run", minutes: 40, strain: n(11.2) }));
    const e = evidenceOf("get_activities", { start: "2026-11-17", end: "2026-11-30", total: 7, workouts }, opts)!;
    expect(e.rows).toHaveLength(5);
    expect(e.rows[0]).toMatchObject({ label: "Run", caption: "Sun, Nov 29 · 40 min · Strain", href: "/activity/w0" });
    expect(e.note).toBe("Showing 5 of 7 recorded workouts.");
    expect(evidenceOf("get_activities", { start: "2026-11-17", end: "2026-11-30", total: 0, workouts: [] }, opts)!.note).toBe("No workouts recorded in this period.");
  });

  it("get_activity: strain, three stats and the zones; a missing workout says so", () => {
    const e = evidenceOf("get_activity", {
      workout: { id: "a 1", day: "2026-11-29", name: "Ride", strain: n(13.1), stats: [1, 2, 3, 4].map((i) => ({ label: `S${i}`, unit: "bpm", ...n(i), baseline: null })), zones: { value: [{ zone: 1, label: "Zone 1", min: 100, max: 120, seconds: 60, typical: [0, 1] }], reason: null, provisional: false }, zoneNote: null },
    }, opts)!;
    expect(e.rows.map((r) => r.label)).toEqual(["Activity strain", "S1", "S2", "S3"]);
    expect(e.zones).toEqual([{ zone: 1, label: "Zone 1", min: 100, max: 120, seconds: 60 }]);
    expect(e.link.href).toBe("/activity/a%201");
    expect(evidenceOf("get_activity", { workout: null, reason: "no_data" }, opts)).toMatchObject({ title: null, note: "That workout is unavailable." });
  });

  it("get_journal_impacts: signed differences with a caution and the intervals", () => {
    const e = evidenceOf("get_journal_impacts", {
      outcome: "hrv", unit: "ms",
      effects: [{ behaviour: "Alcohol", effect: "negative", confidenceInterval: [-9.12, -2.4], delta: -5.6, yesDays: 8, noDays: 30 }],
    }, opts)!;
    expect(e.title).toBe("Habit associations · HRV");
    expect(e.rows[0]).toMatchObject({ label: "Alcohol", metric: n(-5.6), format: "signed1", caption: "8 days with, 30 without" });
    expect(e.note).toBe("Differences in next-day averages, not proof of cause. Alcohol: 90% interval -9.1 to -2.4 ms");
    expect(evidenceOf("get_journal_impacts", { outcome: "recovery", unit: "%", effects: [] }, opts)!.note).toBe("Not enough check-ins to compare habits yet.");
  });

  it("get_health, get_report and get_profile", () => {
    const h = evidenceOf("get_health", { day: "2026-11-30", vitals: [{ vital: "Resting HR", unit: "bpm", ...n(52), status: "in_range" }] }, opts)!;
    expect(h.rows[0]).toMatchObject({ label: "Resting HR", caption: "in range" });
    expect(h.link.href).toBe("/health/monitor?d=2026-11-30");
    const r = evidenceOf("get_report", { period: "2026-W48", start: "2026-11-23", end: "2026-11-29", partial: true, scores: [{ score: "Recovery", ...n(66) }] }, opts)!;
    expect(r.title).toBe("Report · Nov 23 - Nov 29 · Partial");
    expect(r.link.href).toBe("/reports/2026-W48");
    expect(evidenceOf("get_report", { report: null, reason: "no_data" }, opts)!.note).toBe("No report available yet.");
    expect(evidenceOf("get_profile", { age: 40 }, opts)).toEqual({ title: null, rows: [], link: { label: "Your profile", href: "/settings?s=account" } });
    expect(evidenceOf("get_unknown", {}, opts)).toBeNull();
    expect(evidenceOf("get_day", null, opts)).toBeNull();
  });
});

describe("nativeChat evidence", () => {
  it("rides on finished data lookups only", () => {
    const output = { day: "2026-11-30", vitals: [] };
    const messages = [{
      id: "a", role: "assistant",
      parts: [
        { type: "tool-get_health", toolCallId: "1", state: "output-available", input: {}, output },
        { type: "tool-get_health", toolCallId: "2", state: "input-available", input: {} },
        { type: "tool-get_health", toolCallId: "3", state: "output-error", input: {}, errorText: "x" },
      ],
    }] as unknown as UIMessage[];
    const [m] = nativeChat(messages, opts);
    expect(m.parts[0]).toMatchObject({ type: "tool", state: "done", evidence: { title: "Health Monitor · Mon, Nov 30" } });
    expect(m.parts[1]).not.toHaveProperty("evidence");
    expect(m.parts[2]).not.toHaveProperty("evidence");
  });
});
