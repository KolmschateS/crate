import { trackFile } from "@/lib/server/data";
import { notFound, sendFile } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ scope: string; id: string }> }) {
  const { scope, id } = await params;
  const file = await trackFile(scope, id, "spectrogram_png");
  return file ? sendFile(req, file) : notFound();
}
