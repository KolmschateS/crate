import path from "node:path";
import { paths, readJson } from "./config";
import { errorText, parseJson, runCrate } from "./crate";
import { json } from "./http";

/** A track id the engine knows (library/inbox hash or vinyl:<release>:<position>); never starts with "-". */
export const validId = (v: string | null): v is string => !!v && /^[A-Za-z0-9][\w:.-]{0,63}$/.test(v);

/** Runs a read-only engine command and answers with its JSON; the engine's own error message as 400. */
export async function engineGet(cmd: string, args: string[] = []) {
  const r = await runCrate(cmd, { args });
  const out = parseJson(r.stdout);
  if (r.code === 0 && out && !("error" in out)) return json(out);
  return json({ error: typeof out?.error === "string" ? out.error : errorText(r) }, out ? 400 : 500);
}

/** The last `crate dupes` report, next to the state file. */
export async function readDupes() {
  return readJson<Record<string, unknown>>(path.join(path.dirname((await paths()).state), "dupes.json"));
}
