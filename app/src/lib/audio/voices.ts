/**
 * A saved character voice (Generate Audio's right rail). Client-safe: types and pure rules only;
 * the store is `voices-store.ts`, the files `voice-files.ts`.
 */
export interface Voice {
  id: string
  name: string
  how: 'described' | 'uploaded' | 'recorded' | 'video'
  description?: string
  /** ComfyUI input-relative, 48 kHz mono: what VoxCPM2 clones. */
  sample: string
  /** ComfyUI input-relative, 32 kHz stereo: what H3 reads as `<Audio N>`. */
  h3Sample: string
  transcript?: string
  portrait?: boolean
  /** "This is my own voice, or I have the speaker's permission" (required for every way but Describe). */
  consent: boolean
  createdAt: number
}

export const VOICE_WAYS: Voice['how'][] = ['described', 'uploaded', 'recorded', 'video']
export const MIN_SAMPLE_S = 3
/** The server trims a longer stretch to this. */
export const MAX_SAMPLE_S = 30
/** The largest clip Upload / Record take: 30 s of speech is a few MB even as WAV; a film is not a voice sample. */
export const MAX_UPLOAD_MB = 200
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
export const UPLOAD_TOO_BIG = `That file is over ${MAX_UPLOAD_MB} MB: use a short clip of the voice (${MAX_SAMPLE_S} s is plenty)`
export const CONSENT_TEXT = "This is my own voice, or I have the speaker's permission"

/** Below this loudest moment nobody speaks: a muted microphone or the wrong input reads −60 dB and lower. */
export const SILENT_MAX_DB = -40

/** Why a stretch makes no voice (too short, or silent by its loudest moment `maxDb`), or null. */
export function sampleProblem(seconds: number, maxDb?: number): string | null {
  if (seconds < MIN_SAMPLE_S) return `Too short: use at least ${MIN_SAMPLE_S} s of speech.`
  if (maxDb !== undefined && maxDb < SILENT_MAX_DB) {
    return 'That stretch is nearly silent: check the microphone, or keep a part where someone speaks.'
  }
  return null
}

/** `max_volume` from ffmpeg's `volumedetect` output, in dB; null when it is not there. */
export function parseMaxVolume(stderr: string): number | null {
  const m = /max_volume:\s*(-?inf|-?[\d.]+)\s*dB/.exec(stderr)
  if (!m) return null
  return m[1].endsWith('inf') ? -Infinity : Number(m[1])
}

/** ComfyUI's view URL of a file in its input folder (a voice sample). */
export function inputViewUrl(file: string): string {
  const i = file.lastIndexOf('/')
  const q = new URLSearchParams({ filename: file.slice(i + 1), subfolder: i < 0 ? '' : file.slice(0, i), type: 'input' })
  return `/api/comfyui/view?${q}`
}
