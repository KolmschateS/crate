import { existsSync } from "node:fs";
import { expand, readSettings, validateSettings, writeSettings, type Settings } from "@/lib/server/config";
import { guard, json, readBody } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const s = await readSettings();
  return json({ ...s, libraryExists: existsSync(expand(s.library)) });
}

export async function PUT(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const b = await readBody(req);
  const err = validateSettings(b);
  if (err) return json({ error: err }, 400);
  return json(await writeSettings(b as Settings));
}
