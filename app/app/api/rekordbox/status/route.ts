import { errorText, parseJson, runCrate } from "@/lib/server/crate";
import { json } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Is Rekordbox running, how many edits are queued, which backups exist. */
export async function GET() {
  const r = await runCrate("rekordbox-status");
  const out = parseJson(r.stdout);
  return r.code === 0 && out?.ok ? json(out) : json({ error: typeof out?.error === "string" ? out.error : errorText(r) }, 500);
}
