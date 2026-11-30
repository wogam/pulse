// The engine's Google tokens at rest: sealed under the engine secret, readable only with it, and older plain rows
// still read (boot seals them).
import { afterEach, describe, expect, it } from "vitest";
import { setLocalEnv } from "./config";
import { needsSealing, openToken, sealToken } from "./tokenSeal";

const env = (secret: string) => setLocalEnv({ NODE_ENV: "production", DATA_SOURCE: "demo", BETTER_AUTH_SECRET: secret, APP_URL: "https://pulse.local" });

describe("local token sealing", () => {
  afterEach(() => setLocalEnv({}));

  it("round-trips, and never stores the token in the clear", () => {
    env("a".repeat(44));
    const sealed = sealToken("1//refresh-token-value");
    expect(sealed).not.toContain("refresh-token-value");
    expect(needsSealing(sealed)).toBe(false);
    expect(openToken(sealed)).toBe("1//refresh-token-value");
    expect(sealToken("x")).not.toBe(sealToken("x")); // a fresh IV each time
  });

  it("can't be read under another secret (a backup restored on another phone)", () => {
    env("a".repeat(44));
    const sealed = sealToken("1//refresh-token-value");
    env("b".repeat(44));
    expect(openToken(sealed)).toBeNull();
  });

  it("passes plain rows from older engines through, marked for sealing", () => {
    env("a".repeat(44));
    expect(needsSealing("ya29.plain")).toBe(true);
    expect(openToken("ya29.plain")).toBe("ya29.plain");
  });
});
