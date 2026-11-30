// Node globals the server code reads, for the on-device engine (esbuild `inject`): Buffer, and a process with an
// empty environment (the engine passes its configuration explicitly, shims/config.ts).
import { Buffer } from "buffer";

const g = globalThis as typeof globalThis & { Buffer?: typeof Buffer };
g.Buffer ??= Buffer;
g.process ??= { env: { NODE_ENV: "production" }, cwd: () => "/", platform: "ios", versions: {}, nextTick: (fn: () => void) => queueMicrotask(fn) } as unknown as NodeJS.Process;

export { Buffer };
