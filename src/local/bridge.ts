// The engine's line to the iOS app (Pulse/Core/LocalEngine.swift). The app calls in with callAsyncJavaScript
// (engine.ts's `pulse` object); the engine calls out through the `pulse` WebKit message handler, whose replies
// are promises. Bytes travel as base64, the only binary form both sides pass without copying through JSON arrays.

type Native = { postMessage(msg: unknown): Promise<unknown> };

function native(): Native | null {
  const w = globalThis as typeof globalThis & { webkit?: { messageHandlers?: { pulse?: Native } } };
  return w.webkit?.messageHandlers?.pulse ?? null;
}

export const post = <T>(msg: Record<string, unknown>): Promise<T> => {
  const n = native();
  if (!n) return Promise.reject(new Error("no native bridge"));
  return n.postMessage(msg) as Promise<T>;
};

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

type Head = { status: number; headers: [string, string][] } | { error: string };

const NULL_BODY = new Set([101, 103, 204, 205, 304]);
let nextId = 1;

/**
 * fetch for every absolute URL, through the app's URLSession: Google's APIs and the coach's providers answer an app,
 * not a page on a custom scheme (no CORS), and the body streams back in chunks, so the coach's answer arrives as it
 * is written. Aborts (AbortSignal.timeout, a closed chat) cancel the app's task.
 */
export async function nativeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const req = new Request(input, init);
  const signal = init?.signal ?? req.signal;
  signal?.throwIfAborted();
  const id = nextId++;
  const body = req.method === "GET" || req.method === "HEAD" ? null : toBase64(new Uint8Array(await req.arrayBuffer()));
  const cancel = () => void post({ kind: "fetchCancel", id }).catch(() => {});
  signal?.addEventListener("abort", cancel, { once: true });
  const head = await post<Head>({ kind: "fetch", id, url: req.url, method: req.method, headers: [...req.headers], body });
  if ("error" in head) {
    signal?.removeEventListener("abort", cancel);
    if (signal?.aborted) throw signal.reason;
    throw new TypeError(`Network request failed (${head.error})`);
  }
  const stream = new ReadableStream<Uint8Array>({
    async pull(c) {
      const r = await post<{ done: boolean; chunk?: string; error?: string }>({ kind: "fetchRead", id });
      if (r.error) return c.error(new TypeError(`Network request failed (${r.error})`));
      if (r.done) {
        signal?.removeEventListener("abort", cancel);
        return c.close();
      }
      if (r.chunk) c.enqueue(fromBase64(r.chunk));
    },
    cancel,
  });
  return new Response(NULL_BODY.has(head.status) ? null : stream, { status: head.status, headers: head.headers });
}

/** Logs go to the app's console (os_log), never anywhere else. */
export function log(level: "info" | "warn" | "error", args: unknown[]) {
  const text = args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : typeof a === "string" ? a : JSON.stringify(a))).join(" ");
  void post({ kind: "log", level, text }).catch(() => {});
}
