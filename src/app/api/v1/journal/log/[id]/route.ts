import { deleteLogFor } from "@/server/logging";
import { writeRoute } from "../../../_lib";

/** Deletes a logged entry here and, when Pulse wrote it there, at Google. Another app's entry is refused. */
export const DELETE = writeRoute<undefined, { id: string }>((userId, _, s) => deleteLogFor(userId, { id: s.params.id }));
