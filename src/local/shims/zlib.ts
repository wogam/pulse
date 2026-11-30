// node:zlib for the on-device engine: the raw archive's gzip (sources/google/client.ts), on fflate.
import { Buffer } from "buffer";
import { gunzipSync as gunzip, gzipSync as gzip } from "fflate";

const bytes = (v: string | Uint8Array) => (typeof v === "string" ? new TextEncoder().encode(v) : v);
export const gzipSync = (v: string | Uint8Array) => Buffer.from(gzip(bytes(v)));
export const gunzipSync = (v: Uint8Array) => Buffer.from(gunzip(v));
export default { gzipSync, gunzipSync };
