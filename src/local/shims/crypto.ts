// node:crypto for the on-device engine: only what the server code calls (hashes, random bytes, UUIDs, HKDF and
// AES-256-GCM for coach keys), synchronous like Node's, on @noble and WebCrypto's getRandomValues.
import { Buffer } from "buffer";
import { gcm } from "@noble/ciphers/aes.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha1 } from "@noble/hashes/legacy.js";
import { sha256 } from "@noble/hashes/sha2.js";

const toBytes = (v: string | Uint8Array) => (typeof v === "string" ? new TextEncoder().encode(v) : v);
const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) out.set(p, (at += p.length) - p.length);
  return out;
};

export function createHash(algorithm: string) {
  const hash = algorithm === "sha1" ? sha1 : algorithm === "sha256" ? sha256 : null;
  if (!hash) throw new Error(`hash ${algorithm} is not available on this device`);
  const h = hash.create();
  const api = {
    update(v: string | Uint8Array) {
      h.update(toBytes(v));
      return api;
    },
    digest(encoding?: "hex" | "base64" | "base64url") {
      const b = Buffer.from(h.digest());
      return encoding ? b.toString(encoding) : b;
    },
  };
  return api;
}

export function randomBytes(n: number): Buffer {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(n)));
}

export const randomUUID = () => crypto.randomUUID();

export function hkdfSync(digest: string, ikm: string | Uint8Array, salt: string | Uint8Array, info: string | Uint8Array, length: number): ArrayBuffer {
  if (digest !== "sha256") throw new Error(`hkdf ${digest} is not available on this device`);
  return hkdf(sha256, toBytes(ikm), toBytes(salt), toBytes(info), length).slice().buffer;
}

/** AES-256-GCM only. Node streams; this buffers and seals at final(), which is all crypto.ts needs. */
function cipher(encrypt: boolean, key: Uint8Array, iv: Uint8Array) {
  const parts: Uint8Array[] = [];
  let tag: Uint8Array | undefined;
  return {
    update(v: string | Uint8Array, _enc?: string) {
      parts.push(toBytes(v));
      return Buffer.alloc(0);
    },
    final() {
      const data = concat(parts);
      if (encrypt) {
        const sealed = gcm(key, iv).encrypt(data);
        tag = sealed.subarray(sealed.length - 16);
        return Buffer.from(sealed.subarray(0, sealed.length - 16));
      }
      if (!tag) throw new Error("no auth tag");
      return Buffer.from(gcm(key, iv).decrypt(concat([data, tag])));
    },
    getAuthTag: () => Buffer.from(tag!),
    setAuthTag(t: Uint8Array) {
      tag = t;
    },
  };
}

export const createCipheriv = (algorithm: string, key: Uint8Array, iv: Uint8Array) => {
  if (algorithm !== "aes-256-gcm") throw new Error(`${algorithm} is not available on this device`);
  return cipher(true, key, iv);
};
export const createDecipheriv = (algorithm: string, key: Uint8Array, iv: Uint8Array) => {
  if (algorithm !== "aes-256-gcm") throw new Error(`${algorithm} is not available on this device`);
  return cipher(false, key, iv);
};

export default { createHash, randomBytes, randomUUID, hkdfSync, createCipheriv, createDecipheriv };
