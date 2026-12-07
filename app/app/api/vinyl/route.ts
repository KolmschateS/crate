import { json } from "@/lib/server/http";
import { readVinyl } from "@/lib/server/records";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return json(await readVinyl());
}
