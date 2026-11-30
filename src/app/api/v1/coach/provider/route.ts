import { removeProviderFor, saveProviderFor, type Provider } from "@/server/writes/coach";
import type { z } from "zod";
import { writeRoute } from "../../_lib";

/** `{ provider, model, apiKey }`: saved only after one tiny test request with the key works. */
export const PUT = writeRoute((userId, input) => saveProviderFor(userId, input as z.input<typeof Provider>));

/** Forget the provider and the key. */
export const DELETE = writeRoute((userId) => removeProviderFor(userId));
