/** A track the shared player can load: its audio is /api/audio/<scope>/<id>. */
export type PlayerTrack = { id: string; scope: "library" | "inbox"; artist?: string; title?: string; file?: string };
export type PlayerState = { current: PlayerTrack | null; queue: PlayerTrack[]; history: PlayerTrack[] };
export type PlayerAction =
  | { type: "play" | "enqueue" | "playNext" | "remove"; track: PlayerTrack }
  | { type: "move"; track: PlayerTrack; by: 1 | -1 }
  | { type: "next" };

export const HISTORY_MAX = 200;
export const emptyPlayer: PlayerState = { current: null, queue: [], history: [] };

const same = (a: PlayerTrack) => (b: PlayerTrack) => a.id === b.id && a.scope === b.scope;
const without = (xs: PlayerTrack[], t: PlayerTrack) => xs.filter((x) => !same(t)(x));
const pick = ({ id, scope, artist, title, file }: PlayerTrack): PlayerTrack => ({ id, scope, artist, title, file });

/** Now playing, the "Up next" queue and the recently played list (newest first). */
export function playerReducer(s: PlayerState, a: PlayerAction): PlayerState {
  if (a.type === "next") return s.queue.length ? playerReducer(s, { type: "play", track: s.queue[0] }) : s;
  const t = pick(a.track); // callers pass whole library rows; keep history small in localStorage
  if (a.type === "play") return { current: t, queue: without(s.queue, t), history: [t, ...without(s.history, t)].slice(0, HISTORY_MAX) };
  if (a.type === "enqueue") return s.queue.some(same(t)) ? s : { ...s, queue: [...s.queue, t] };
  if (a.type === "playNext") return { ...s, queue: [t, ...without(s.queue, t)] };
  if (a.type !== "move") return { ...s, queue: without(s.queue, t) }; // remove
  const i = s.queue.findIndex(same(t)), j = i + a.by;
  if (i < 0 || j < 0 || j >= s.queue.length) return s;
  const queue = [...s.queue];
  [queue[i], queue[j]] = [queue[j], queue[i]];
  return { ...s, queue };
}

/** CSS box that shows only the plot of a spectrogram image: crate/scan.py draws ffmpeg showspectrumpic at s=1024x384
 * with legend=1, a 1024×384 plot centred between equal side margins and 64 px above and below (1306×512 in all). */
export function plotCrop(naturalWidth: number) {
  if (naturalWidth <= 1024) return { width: "100%", left: "0%", height: "100%", top: "0%" };
  const pct = (n: number) => `${n * 100}%`;
  return { width: pct(naturalWidth / 1024), left: pct(-(naturalWidth - 1024) / 2 / 1024), height: pct(512 / 384), top: pct(-64 / 384) };
}

/** Position 0–1 under a pointer at `clientX` on a bar. */
export const seekFraction = (clientX: number, bar: { left: number; width: number }) =>
  Math.min(1, Math.max(0, (clientX - bar.left) / bar.width));
