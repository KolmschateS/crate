import { engineJson } from "@/lib/server/crate";
import { guard } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return guard(req) ?? engineJson("playlist-undo");
}
