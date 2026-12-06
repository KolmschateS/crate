import { paths } from "@/lib/server/config";
import { readState } from "@/lib/server/data";
import { inside, json } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The state file without absolute paths; hasAudio / hasSpectrogram tell the UI what it may request. */
export async function GET() {
  const [s, p] = await Promise.all([readState(), paths()]);
  const roots = [...p.sources, p.library, p.quarantine];
  const tracks = Object.fromEntries(
    await Promise.all(
      Object.entries(s.tracks).map(async ([id, t]) => {
        const { path, spectrogram_png, ...rest } = t;
        return [id, { ...rest, hasAudio: !!(await inside(path, roots)), hasSpectrogram: !!(await inside(spectrogram_png, [p.cache])) }];
      }),
    ),
  );
  return json({ ...s, tracks });
}
