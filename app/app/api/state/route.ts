import { stat } from "node:fs/promises";
import { paths } from "@/lib/server/config";
import { readState } from "@/lib/server/data";
import { inside, json } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The state file without absolute paths; hasAudio / hasSpectrogram tell the UI what it may request, size is the
 * readable file's bytes (else what the scan recorded) and duplicateId the inbox track a duplicate repeats. */
export async function GET() {
  const [s, p] = await Promise.all([readState(), paths()]);
  const roots = [...p.sources, p.library, p.quarantine];
  const byPath = new Map(Object.entries(s.tracks).map(([id, t]) => [t.path, id]));
  const tracks = Object.fromEntries(
    await Promise.all(
      Object.entries(s.tracks).map(async ([id, t]) => {
        const { path, spectrogram_png, ...rest } = t;
        const real = await inside(path, roots);
        const duplicateId = t.duplicate_of ? byPath.get(t.duplicate_of) : undefined;
        const st = real ? await stat(real).catch(() => null) : null;
        return [id, {
          ...rest, hasAudio: !!real, hasSpectrogram: !!(await inside(spectrogram_png, [p.cache])),
          ...(real && { size: st?.size ?? rest.size }), ...(duplicateId && { duplicateId }),
          // Scanned before Crate kept downloadedAt (the next scan stores it): the file's time is the best guess.
          ...(!rest.downloadedAt && st && { downloadedAt: st.mtime.toISOString() }),
        }];
      }),
    ),
  );
  return json({ ...s, tracks });
}
