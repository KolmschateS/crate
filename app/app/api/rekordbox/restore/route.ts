import { parseJson, runCrate } from "@/lib/server/crate";
import { guard, json, readBody } from "@/lib/server/http";
import { engineBusy } from "@/lib/server/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const name = ((await readBody(req)) as { name?: unknown } | undefined)?.name;
  if (typeof name !== "string" || !/^master-\d{8}-\d{6}$/.test(name)) return json({ error: "name must be a backup name like master-20261207-020304" }, 400);
  // shortcut: a write job could still start while this runs; one local user, restores are rare.
  const busy = engineBusy();
  if (busy) return json({ error: `A ${busy.type} job is running` }, 409);
  const r = await runCrate("rekordbox-restore", { args: ["--name", name] });
  const out = parseJson(r.stdout);
  if (r.code === 0 && out?.ok) return json(out);
  const error = typeof out?.error === "string" ? out.error : "The engine could not restore the backup";
  return json({ error }, error === "Close Rekordbox first" ? 409 : 400);
}
