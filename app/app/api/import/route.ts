import { errorText, parseJson, runCrate } from "@/lib/server/crate";
import { guard, json, readBody } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Audio files and zips in the import folders (Downloads). */
export async function GET() {
  const r = await runCrate("import-list");
  const out = parseJson(r.stdout);
  return r.code === 0 && Array.isArray(out?.files) ? json(out) : json({ error: typeof out?.error === "string" ? out.error : errorText(r) }, 500);
}

/** Moves the picked files into the Imports folder; the engine checks each path is inside an import folder. */
export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const paths = ((await readBody(req)) as { paths?: unknown } | undefined)?.paths;
  if (!Array.isArray(paths) || !paths.length || paths.length > 5000 || !paths.every((p) => typeof p === "string" && p.length > 0 && p.length <= 4096)) {
    return json({ error: "body must be {paths: [file, ...]} (1–5000 paths)" }, 400);
  }
  const r = await runCrate("import-move", { stdin: JSON.stringify({ paths }) });
  const out = parseJson(r.stdout);
  return r.code === 0 && out && !("error" in out) ? json(out) : json({ error: typeof out?.error === "string" ? out.error : errorText(r) }, 500);
}
