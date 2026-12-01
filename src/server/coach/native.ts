// A saved coach chat as the native app draws it: the AI SDK's UI message parts reduced to text, a caption for each data
// lookup (with its finished output as a display-ready card, evidence.ts), and each log call's preview with where it
// stands. The app sends turns and answers to the same /api/coach
// endpoint the web chat uses; this is only how it reads a chat back.
import type { UIMessage } from "ai";
import { logPreview, TOOL_RUNNING, type LogToolInput } from "@/lib/coachLog";
import { isLogTool, RECONNECT } from "@/lib/log";
import { evidenceOf, type EvidenceOptions, type NativeEvidence } from "./evidence";
import type { LogOutput } from "./logTools";

export type NativePart =
  | { type: "text"; text: string }
  | { type: "tool"; text: string; state: "running" | "done" | "error"; evidence?: NativeEvidence }
  /** `approvalId` while it waits for the user, on the newest message only (older ones were answered by moving on). */
  | { type: "log"; title: string; detail: string; when: string; state: "preparing" | "pending" | "logging" | "logged" | "declined" | "failed"; note: string | null; approvalId: string | null };

export type NativeMessage = { id: string; role: "user" | "assistant"; parts: NativePart[] };

type ToolPart = { type: string; state: string; input?: unknown; output?: unknown; approval?: { id: string; approved?: boolean; isAutomatic?: boolean } };

function logPart(name: Parameters<typeof logPreview>[0], p: ToolPart): NativePart {
  const base = { type: "log" as const, approvalId: null, note: null };
  if (p.state === "input-streaming" || p.state === "input-available") return { ...base, title: "", detail: "", when: "", state: "preparing" };
  const { title, detail, when } = logPreview(name, (p.input ?? {}) as LogToolInput);
  const at = { ...base, title, detail, when };
  if (p.state === "output-available") {
    const out = p.output as LogOutput;
    return out.logged ? { ...at, state: "logged" } : { ...at, state: "failed", note: out.error === RECONNECT ? "Reconnect Google in Settings to allow logging." : out.error };
  }
  if (p.state === "output-error") return { ...at, state: "failed" };
  if (p.state === "output-denied" || (p.state === "approval-responded" && !p.approval?.approved)) return { ...at, state: "declined" };
  if (p.state === "approval-responded") return { ...at, state: "logging" };
  if (p.state === "approval-requested" && p.approval && !p.approval.isAutomatic) return { ...at, state: "pending", approvalId: p.approval.id };
  return { ...at, state: "logging" };
}

function partOf(p: UIMessage["parts"][number], opts: EvidenceOptions): NativePart | null {
  if (p.type === "text") return p.text.trim() ? { type: "text", text: p.text } : null;
  if (!p.type.startsWith("tool-")) return null;
  const name = p.type.slice(5);
  const tool = p as unknown as ToolPart;
  if (isLogTool(name)) return logPart(name, tool);
  const text = TOOL_RUNNING[name] ?? "Looking at your data…";
  if (tool.state === "output-available") {
    const evidence = evidenceOf(name, tool.output, opts);
    return { type: "tool", text, state: "done", ...(evidence && { evidence }) };
  }
  return { type: "tool", text, state: tool.state === "output-error" ? "error" : "running" };
}

/** The chat for the app. A confirmation still open on an older message (the user moved on) reads as declined. */
export function nativeChat(messages: UIMessage[], opts: EvidenceOptions = { timeZone: "UTC", timeFormat: "24" }): NativeMessage[] {
  const out = messages
    .filter((m): m is UIMessage & { role: "user" | "assistant" } => m.role === "user" || m.role === "assistant")
    .map((m) => ({ id: m.id, role: m.role, parts: m.parts.map((p) => partOf(p, opts)).filter((p): p is NativePart => p !== null) }));
  out.forEach((m, i) => {
    if (i === out.length - 1) return;
    m.parts = m.parts.map((p) => (p.type === "log" && p.state === "pending" ? { ...p, state: "declined", approvalId: null } : p));
  });
  return out;
}
