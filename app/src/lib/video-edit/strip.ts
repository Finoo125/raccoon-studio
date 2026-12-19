/**
 * How many thumbnails a clip's strip on the timeline holds: one per ~70 px, rounded up to a power of two and at most
 * 32, so zooming asks the server for a few strips per clip instead of a new one at every step (each is an ffmpeg run).
 */
export function stripCount(widthPx: number): number {
  const want = Math.max(1, Math.ceil(widthPx / 70))
  return Math.min(32, 2 ** Math.ceil(Math.log2(want)))
}
