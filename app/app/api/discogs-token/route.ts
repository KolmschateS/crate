import { parseJson, runCrate } from "@/lib/server/crate";
import { guard, json, readBody } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const failed = () => json({ error: "The engine could not handle the Discogs token" }, 500);

async function status() {
  const r = await runCrate("token", { args: ["--status"] });
  const out = parseJson(r.stdout);
  return r.code === 0 && typeof out?.set === "boolean" ? json({ set: out.set }) : failed();
}

// The token only travels from the PUT body to the engine's stdin: never logged, echoed or returned.
// --set and --clear print {ok:true}; the answer is the fresh --status.
async function change(arg: "--set" | "--clear", stdin?: string) {
  const r = await runCrate("token", { args: [arg], stdin });
  return r.code === 0 && parseJson(r.stdout)?.ok === true ? status() : failed();
}

export async function GET() {
  return status();
}

export async function PUT(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const t = ((await readBody(req)) as { token?: unknown } | undefined)?.token;
  if (typeof t !== "string" || !/^\S{1,200}$/.test(t)) return json({ error: "token must be 1–200 characters without spaces" }, 400);
  return change("--set", t);
}

export async function DELETE(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  return change("--clear");
}
