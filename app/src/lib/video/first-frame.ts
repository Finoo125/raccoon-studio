/**
 * Follow an edited frame's "Edit the first frame" (spec 2026-11-30 part 3): frame 0 of the clip at the size the edit
 * renders, cropped as VideoHelperSuite crops the render. Taken by ffmpeg on the server, not from the browser's player:
 * Edge decodes an untagged H3 clip as BT.709, VideoHelperSuite (OpenCV) as BT.601 whatever the tag — up to ~7 dE on reds, which put
 * unedited areas into the colour match's key and moved its target (final review #2). Frame 0 is also frame 0 at any
 * frame rate, where a player seek to half a 24 fps frame lands on frame 1 of a 60 fps phone clip.
 */
export function buildFirstFrameArgs(input: string, width: number, height: number): string[] {
  return [
    '-v', 'error', '-i', input,
    '-vf', `scale=${width}:${height}:force_original_aspect_ratio=increase:in_color_matrix=bt601,crop=${width}:${height}`,
    '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-',
  ]
}

/**
 * One frame at `seconds`, at the clip's own display size. No scale filter and no forced matrix: ffmpeg's defaults (the
 * clip's colour tags, untagged = bt601, autorotate) are what the swap node's decoder does, so a face picked here is cut
 * from the pixels the swap matches against.
 */
export function buildFrameAtArgs(input: string, seconds: number): string[] {
  return ['-v', 'error', '-ss', Math.max(0, seconds).toFixed(3), '-i', input, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-']
}

/** A render size: whole pixels, 32–4096 a side. */
export function firstFrameSizeOk(width: number, height: number): boolean {
  return [width, height].every((n) => Number.isInteger(n) && n >= 32 && n <= 4096)
}
