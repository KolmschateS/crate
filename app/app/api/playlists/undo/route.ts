import { stepJson } from "@/lib/server/crate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return stepJson(req, "playlist-undo");
}
