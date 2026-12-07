import { parseJson, runCrate } from "@/lib/server/crate";
import { guard, json, readBody } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** What Claude sees when it reads a gig description: tag names, the BPM range and past gig names and dates. */
export async function GET() {
  const r = await runCrate("gig-context");
  const out = parseJson(r.stdout);
  return r.code === 0 && out ? json(out) : json({ error: "The engine could not read the library" }, 500);
}

/** Plans a set from {constraints, id?, description?} (`id`: regenerate that set, keeping its locked tracks). */
export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const b = ((await readBody(req)) ?? {}) as Record<string, unknown>;
  const c = b.constraints;
  const error = !c || typeof c !== "object" || Array.isArray(c) ? "The gig constraints are missing"
    : b.id !== undefined && !(typeof b.id === "string" && /^[a-z0-9]{1,32}$/.test(b.id)) ? "Unknown set"
    : b.description !== undefined && !(typeof b.description === "string" && b.description.length <= 1000) ? "Keep the description under 1000 characters" : null;
  if (error) return json({ error }, 400);
  const body = { constraints: c, ...(b.id ? { id: b.id } : {}), ...(b.description !== undefined ? { description: b.description } : {}) };
  const r = await runCrate("gig-build", { stdin: JSON.stringify(body) });
  const out = parseJson(r.stdout);
  return r.code === 0 && out?.ok ? json(out) : json({ error: typeof out?.error === "string" ? out.error : "The engine could not plan the set" }, 400);
}
