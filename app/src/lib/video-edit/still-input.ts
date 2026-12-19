/**
 * A picture on the timeline as an ffmpeg input: `args` before its `-i`, and `filter` at the start of its chain. A still
 * picture is looped at the clip's rate for its length. A GIF is a picture of its first frame (part 7, D3): ffmpeg reads a
 * GIF with its own reader, which has no `-loop` (the export and the strip failed with "Option not found"), so it is read
 * as it is and its first frame held (Results #30). The preview's `createImageBitmap` shows that same first frame.
 */
export function stillInput(path: string, fps: number, sec: number): { args: string[]; filter: string } {
  if (/\.gif$/i.test(path)) return { args: ['-i', path], filter: `trim=end_frame=1,loop=loop=-1:size=1:start=0,setpts=N/${fps}/TB,` }
  return { args: ['-loop', '1', '-framerate', String(fps), '-t', String(Number(sec.toFixed(6))), '-i', path], filter: '' }
}
