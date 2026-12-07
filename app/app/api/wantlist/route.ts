import { json } from "@/lib/server/http";
import { readWantlist } from "@/lib/server/records";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return json(await readWantlist());
}
