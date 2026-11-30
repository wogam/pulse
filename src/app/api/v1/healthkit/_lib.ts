// Apple Health routes for the iPhone app (contract: pulse-swift's docs/healthkit-sync.md). A demo server refuses them:
// its generated data must never land in a real Health store, nor HealthKit's in the shared demo account.
import type { NextRequest } from "next/server";
import { getConfig } from "@/server/config";
import { apiError, body, result, session } from "../_lib";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export function healthRoute<T>(run: (userId: number, body: unknown) => Promise<Result<T>>) {
  return async function POST(req: NextRequest) {
    const s = await session(req);
    if (s instanceof Response) return s;
    if (getConfig().dataSource === "demo") return apiError(403, "demo");
    return result(await run(s.user.userId, await body(req)));
  };
}
