// Select Behaviors for native clients. GET: the user's behaviours (hidden ones included) and the catalogue by category.
// PUT `{ tags }`: the journal asks exactly these. POST `{ label }`: add a custom behaviour; answers its `tag`.
import { BEHAVIOR_CATEGORIES, BEHAVIORS } from "@/lib/behaviors";
import { MAX_TAGS } from "@/server/journalTags";
import { getBehaviours } from "@/server/queries/journal";
import { addCustomTagFor, saveBehavioursFor } from "@/server/writes/journal";
import { ctxRoute, writeRoute } from "../../_lib";

export const GET = ctxRoute(async (ctx) => ({
  ...(await getBehaviours(ctx)),
  max: MAX_TAGS,
  catalogue: BEHAVIOR_CATEGORIES.map((c) => ({ ...c, items: BEHAVIORS.filter((b) => b.category === c.key).map(({ key, label, question }) => ({ key, label, question })) })),
}));

export const PUT = writeRoute((userId, input) => saveBehavioursFor(userId, input as { tags: string[] }));

export const POST = writeRoute((userId, input) => addCustomTagFor(userId, input as { label: string }));
