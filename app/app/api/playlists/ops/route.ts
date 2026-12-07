import { engineJson } from "@/lib/server/crate";
import { guard, json, readBody } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES = ["createFolder", "createList", "rename", "moveNode", "deleteNode", "duplicate", "addTracks", "moveTracks", "removeTracks", "setOrder"];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Queues playlist ops ({ops: [{type, ...}]}, 1–500) or drops one ({dismiss: id}); the engine checks each op's fields
 * against the tree and refuses the whole batch on the first bad one. */
export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const b = await readBody(req);
  if (isObj(b) && typeof b.dismiss === "string" && b.dismiss.length <= 64) return engineJson("playlist-ops", { stdin: JSON.stringify({ dismiss: b.dismiss }) });
  const ops = isObj(b) ? b.ops : undefined;
  if (!Array.isArray(ops) || !ops.length || ops.length > 500 || !ops.every((o) => isObj(o) && TYPES.includes(o.type as string))) {
    return json({ error: `body must be {ops: [{type: ${TYPES.join("|")}, ...}]} with 1–500 ops, or {dismiss: id}` }, 400);
  }
  return engineJson("playlist-ops", { stdin: JSON.stringify({ ops }) });
}
