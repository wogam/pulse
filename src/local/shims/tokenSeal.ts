// tokenSeal.ts for the on-device engine: Google's access and refresh tokens are encrypted in the database, which the
// app saves to Application Support (and so into iCloud and computer backups). AES-256-GCM under a key derived from
// the engine secret, which lives only in this device's Keychain (ThisDeviceOnly), so a restored backup on another
// phone holds tokens nobody can read: that phone shows Google as disconnected and asks to connect again.
import { Buffer } from "buffer";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "./crypto";
import { getConfig } from "./config";

const PREFIX = "sealed:v1:";

function key(): Buffer {
  const secret = getConfig().authSecret;
  if (!secret) throw new Error("no_secret");
  return Buffer.from(hkdfSync("sha256", secret, "", "pulse:google-token", 32));
}

export function sealToken(token: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(token, "utf8"), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}

export function openToken(stored: string): string | null {
  if (!stored.startsWith(PREFIX)) return stored; // written before sealing; boot seals it (engine.ts)
  try {
    const blob = Buffer.from(stored.slice(PREFIX.length), "base64");
    const d = createDecipheriv("aes-256-gcm", key(), blob.subarray(0, 12));
    d.setAuthTag(blob.subarray(12, 28));
    return Buffer.concat([d.update(blob.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function needsSealing(stored: string): boolean {
  return !stored.startsWith(PREFIX);
}
