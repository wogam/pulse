// push.ts for the on-device engine: there is no Web Push from a phone to itself. The worker's notify calls are no-ops.
import type { Db } from "../../server/db";

export async function notifyRecovery(_db: Db, _userId: number) {}
export async function notifyBrief(_db: Db, _userId: number) {}
export async function notifySyncProblem(_db: Db, _userId: number) {}
export async function saveSubscription() {}
export async function removeSubscription() {}
