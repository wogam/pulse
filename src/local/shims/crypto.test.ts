// The engine's node:crypto stand-in must agree with Node's: hashes are stored (raw archive, migrations) and coach keys
// sealed on one side must open on the other.
import * as node from "node:crypto";
import { describe, expect, it } from "vitest";
import * as shim from "./crypto";

describe("local crypto shim", () => {
  it("hashes like Node", () => {
    for (const alg of ["sha1", "sha256"]) {
      expect(shim.createHash(alg).update("pulse").update(new Uint8Array([1, 2])).digest("hex")).toBe(
        node.createHash(alg).update("pulse").update(new Uint8Array([1, 2])).digest("hex"),
      );
    }
  });

  it("derives HKDF keys like Node", () => {
    const a = Buffer.from(shim.hkdfSync("sha256", "secret", "", "pulse:coach-key", 32));
    const b = Buffer.from(node.hkdfSync("sha256", "secret", "", "pulse:coach-key", 32));
    expect(a.equals(b)).toBe(true);
  });

  it("seals AES-256-GCM in the same format (iv | tag | body) both ways", () => {
    const key = node.randomBytes(32);
    const iv = node.randomBytes(12);
    const c = shim.createCipheriv("aes-256-gcm", key, iv);
    const body = Buffer.concat([c.update("sk-test-key", "utf8"), c.final()]);
    const d = node.createDecipheriv("aes-256-gcm", key, iv);
    d.setAuthTag(c.getAuthTag());
    expect(Buffer.concat([d.update(body), d.final()]).toString("utf8")).toBe("sk-test-key");

    const n = node.createCipheriv("aes-256-gcm", key, iv);
    const nb = Buffer.concat([n.update("sk-other", "utf8"), n.final()]);
    const s = shim.createDecipheriv("aes-256-gcm", key, iv);
    s.setAuthTag(n.getAuthTag());
    expect(Buffer.concat([s.update(nb), s.final()]).toString("utf8")).toBe("sk-other");
  });

  it("refuses a tampered blob", () => {
    const key = node.randomBytes(32);
    const iv = node.randomBytes(12);
    const c = shim.createCipheriv("aes-256-gcm", key, iv);
    const body = Buffer.concat([c.update("x"), c.final()]);
    body[0] ^= 1;
    const d = shim.createDecipheriv("aes-256-gcm", key, iv);
    d.setAuthTag(c.getAuthTag());
    expect(() => d.final.call((d.update(body), d))).toThrow();
  });
});
