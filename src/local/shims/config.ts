// config.ts for the on-device engine: the server's own parsing, from the environment the app hands over at boot
// (../engine.ts); the build keeps this file's own import of the server's config.ts. The iOS OAuth client has no secret (PKCE instead), so Google's is blank once parsed.
import { parseConfig as parseServerConfig } from "../../server/config";

export { ConfigError } from "../../server/config";

type Env = Record<string, string | undefined>;

export function parseConfig(env: Env) {
  const google = env.DATA_SOURCE === "google";
  const c = parseServerConfig(google ? { ...env, GOOGLE_CLIENT_SECRET: "pkce" } : env);
  return { ...c, google: c.google ? { ...c.google, clientSecret: "" } : null };
}

export type Config = ReturnType<typeof parseConfig>;

const g = globalThis as typeof globalThis & { __pulseEnv?: Env; __pulseConfig?: Config };

export function setLocalEnv(env: Env) {
  g.__pulseEnv = env;
  g.__pulseConfig = undefined;
}

export function getConfig(): Config {
  return (g.__pulseConfig ??= parseConfig(g.__pulseEnv ?? {}));
}
