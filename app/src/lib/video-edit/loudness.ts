/**
 * Even loudness (spec §4.7): ffmpeg's `loudnorm` measures the whole mix in a first pass and prints its numbers as JSON
 * on stderr; the export then applies them in one linear pass. ffmpeg falls back to dynamic levelling when a linear
 * gain would push the peaks over the limit, and says so in the second pass's `normalization_type`.
 */

export interface LoudnormStats {
  input_i: number
  input_tp: number
  input_lra: number
  input_thresh: number
  target_offset: number
  output_i?: number
  normalization_type?: 'linear' | 'dynamic'
}

/** The last loudnorm JSON block in ffmpeg's stderr; null when there is none or the mix is silent (`-inf`). */
export function parseLoudnorm(stderr: string): LoudnormStats | null {
  const blocks = stderr.match(/\{[^{}]*"input_i"[^{}]*\}/g)
  if (!blocks) return null
  let raw: Record<string, string>
  try {
    raw = JSON.parse(blocks[blocks.length - 1]) as Record<string, string>
  } catch {
    return null
  }
  const n = (k: string) => Number(raw[k])
  const stats: LoudnormStats = {
    input_i: n('input_i'), input_tp: n('input_tp'), input_lra: n('input_lra'), input_thresh: n('input_thresh'),
    target_offset: n('target_offset'),
  }
  if ([stats.input_i, stats.input_tp, stats.input_lra, stats.input_thresh, stats.target_offset].some((x) => !Number.isFinite(x))) return null
  if (Number.isFinite(n('output_i'))) stats.output_i = n('output_i')
  if (raw.normalization_type === 'linear' || raw.normalization_type === 'dynamic') stats.normalization_type = raw.normalization_type
  return stats
}
