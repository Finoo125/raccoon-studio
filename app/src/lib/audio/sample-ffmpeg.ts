import { MAX_SAMPLE_S } from './voices'

/** ffmpeg args (for `runFfmpeg`, which adds `-v error`): the stretch start…end, at most 30 s, as 16-bit WAV. */
export function sampleArgs(
  input: string,
  out: string,
  startS: number,
  endS: number,
  opts: { rate: 48000 | 32000; channels: 1 | 2 },
): string[] {
  const end = Math.min(endS, startS + MAX_SAMPLE_S)
  return [
    '-y', '-ss', String(startS), '-to', String(end), '-i', input,
    '-vn', '-ac', String(opts.channels), '-ar', String(opts.rate), '-c:a', 'pcm_s16le', out,
  ]
}

/** One frame at `atS`, as a small square JPEG (a voice's portrait). */
export function portraitArgs(input: string, out: string, atS: number): string[] {
  return [
    '-y', '-ss', String(atS), '-i', input, '-frames:v', '1',
    '-vf', 'scale=384:384:force_original_aspect_ratio=increase,crop=384:384', '-q:v', '3', out,
  ]
}
