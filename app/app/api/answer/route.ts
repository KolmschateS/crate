import { parseJson, runCrate } from "@/lib/server/crate";
import { guard, json, readBody } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const str = (v: unknown) => typeof v === "string";
const BULK_ANSWERS = ["approve", "quarantine", "skip"];

/** The engine's stdin for a valid body (only the fields its kind uses), or an error message. */
function toEngine(b: Record<string, unknown> | undefined): object | string {
  if (b?.kind === "genre") {
    if (!str(b.id) || !str(b.genre) || (b.genre as string).length > 60) return "body must be {kind: genre, id, genre} with genre at most 60 characters";
    return { kind: b.kind, id: b.id, genre: b.genre };
  }
  if (b?.kind === "intake") {
    const tags = b.myTags;
    if (!str(b.id) || !Array.isArray(tags) || tags.length > 100 || !tags.every((t) => str(t) && t) || !Number.isInteger(b.rating) || (b.rating as number) < 0 || (b.rating as number) > 5) {
      return "body must be {kind: intake, id, myTags: at most 100 tag names, rating: 0–5}";
    }
    return { kind: b.kind, id: b.id, myTags: tags, rating: b.rating };
  }
  if (b?.kind === "bulk") {
    const ids = b.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 1000 || !ids.every(str) || !BULK_ANSWERS.includes(b.answer as string)) {
      return "body must be {kind: bulk, ids: 1–1000 strings, answer: approve|quarantine|skip}";
    }
    return { kind: b.kind, ids, answer: b.answer };
  }
  if (!b || (b.kind !== "track" && b.kind !== "question") || !str(b.id) || !str(b.answer)) {
    return "body must be {kind: track|question|genre|intake|bulk, id, answer}";
  }
  if ((b.note !== undefined && !str(b.note)) || (b.edit !== undefined && (typeof b.edit !== "object" || b.edit === null))) {
    return "note must be a string and edit an object";
  }
  const { kind, id, answer, edit, note } = b;
  return { kind, id, answer, edit, note };
}

export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const body = toEngine((await readBody(req)) as Record<string, unknown> | undefined);
  if (typeof body === "string") return json({ error: body }, 400);
  const r = await runCrate("answer", { stdin: JSON.stringify(body) });
  const out = parseJson(r.stdout);
  if (r.code === 0 && out?.ok) return json("ids" in body ? { ok: true, count: out.count } : { ok: true });
  return json({ error: typeof out?.error === "string" ? out.error : "The engine could not save the answer" }, 400);
}
