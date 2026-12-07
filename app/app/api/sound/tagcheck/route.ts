import { engineGet } from "@/lib/server/sound";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Family outliers and missing style tags, minus the ignored ones. */
export async function GET() {
  return engineGet("tagcheck");
}
