import type { NextRequest } from "next/server";
import { SCORE_DOCS } from "@/app/(app)/more/how-it-works/content";
import { json, session } from "../_lib";

/** How Pulse works: one explainer per score (`SCORE_DOCS`), the same text the web's pages render, as JSON. */
export async function GET(req: NextRequest) {
  const s = await session(req);
  if (s instanceof Response) return s;
  return json({ scores: SCORE_DOCS });
}
