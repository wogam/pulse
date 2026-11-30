import { disconnectGoogleFor } from "@/server/writes/settings";
import { writeRoute } from "../../_lib";

/** Disconnect Google: revoke every permission at Google and forget the grant. The stored data stays. */
export const DELETE = writeRoute((userId) => disconnectGoogleFor(userId));
