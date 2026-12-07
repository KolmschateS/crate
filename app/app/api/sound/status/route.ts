import { engineGet } from "@/lib/server/sound";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Audio extra, models and fpcalc installed; tracks analysed out of the total. */
export async function GET() {
  return engineGet("audio-status");
}
