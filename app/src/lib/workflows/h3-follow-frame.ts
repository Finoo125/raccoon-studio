/**
 * Edit Video's Follow an edited frame, Viggle engine (spec 2026-11-30-edit-video-new-tasks-design.md, part 3): the
 * limits of Viggle Remake's node and its prompt. Pure; the graph is built in minimax-h3.ts (`buildViggleFollow`).
 * Imports no builder: the grid snap is copied, as h3-new-sound.ts does.
 */

/** Viggle Remake's edit LoRA (Viggle/Viggle-Remake `comfyui/`, MiniMax H3 Community licence), loaded in bypass mode. */
export const VIGGLE_LORA = 'viggle_remake_edit_comfyui.safetensors'
/** Viggle Remake's `edit` schedule (its COMFYUI.md): six steps, euler. */
export const VIGGLE_SIGMAS = '1.0, 0.983607, 0.96, 0.923077, 0.857143, 0.705882, 0.0'
/** Its node's frame bounds (17n+5): 3.75 s to 14.4 s at 24 fps. */
export const VIGGLE_MIN_FRAMES = 90
export const VIGGLE_MAX_FRAMES = 345
/** Its node's short edge: 480–736 in steps of 32 (other sizes are cover-cropped to a 16:9-class canvas). */
const SHORT_MIN = 480
const SHORT_MAX = 736
/** The starter table's slack (starter.ts `VRAM_SLACK`): a 23.6 GB reading is a 24 GB card. */
const VRAM_SLACK = 0.5

/**
 * Whether Follow an edited frame's colour match is on: its own task (an old Change something + first frame job reads
 * off), the Standard engine, and the switch not off.
 */
export function matchColourOn(p: { editVideoTask?: string; editEngine?: 'standard' | 'viggle'; editMatchColour?: boolean }): boolean {
  return p.editVideoTask === 'follow-frame' && p.editEngine !== 'viggle' && p.editMatchColour !== false
}

/** The frames an edit renders (`h3EditFrames`: the clip snapped DOWN to 17k+5, at most 362); null outside 5–372. */
function editFrames(sourceFrames: number): number | null {
  if (!Number.isFinite(sourceFrames) || sourceFrames < 5 || sourceFrames > 372) return null
  const n = Math.min(Math.floor(sourceFrames), 362)
  return n - ((((n - 5) % 17) + 17) % 17)
}

/** The frames Viggle renders: the edit's own count, when it lies within its node's bounds; else null. */
export function viggleFrames(sourceFrames: number): number | null {
  const n = editFrames(sourceFrames)
  return n !== null && n >= VIGGLE_MIN_FRAMES && n <= VIGGLE_MAX_FRAMES ? n : null
}

/** Why Viggle cannot take this clip, or null. */
export function viggleClipProblem(sourceFrames: number): string | null {
  if (viggleFrames(sourceFrames) !== null) return null
  return sourceFrames >= VIGGLE_MIN_FRAMES ? 'Up to 14 s with Viggle; Standard takes longer clips' : 'Viggle needs at least 3.75 s'
}

/**
 * 24 GB cards and up render the int8 PRISM, with which Viggle was measured; 12–23 GB cards render PRISM's W6A8 file,
 * with which its bypass LoRA never ran. An unknown card is offered it, as elsewhere in the app.
 */
export function viggleCardProblem(vramGb: number | null): string | null {
  return vramGb !== null && vramGb + VRAM_SLACK < 24 ? 'Needs a 24 GB card for now' : null
}

/** The edit's render size with its short edge brought into 480–736, the long edge from the aspect (both /32). */
export function viggleSize(size: { w: number; h: number }): { w: number; h: number } {
  const snap = (n: number) => Math.max(32, Math.round(n / 32) * 32)
  const portrait = size.h > size.w
  const short = Math.min(SHORT_MAX, Math.max(SHORT_MIN, Math.min(size.w, size.h)))
  const long = snap(short * (Math.max(size.w, size.h) / Math.min(size.w, size.h)))
  return portrait ? { w: short, h: long } : { w: long, h: short }
}

/** MM:SS.mmm, as H3's timed shots are written. */
const stamp = (seconds: number) => {
  const m = Math.floor(seconds / 60)
  const s = seconds - m * 60
  return `${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`
}

/**
 * The generic six-section prompt (Viggle's PROMPTING.md shape) filled from the words; measured against the round's
 * hand-written prompts (spec, "Measured (Plan 2)"). `frames` = what renders; the shot ends on its last frame.
 */
export function h3ViggleFollowPrompt(words: string, frames: number): string {
  const said = words.trim().replace(/[.\s]+$/, '')
  const Said = said.charAt(0).toUpperCase() + said.slice(1)
  return `subject_definitions:
<Video 1> is the source video for the target video edit.
<Picture 1> is a frame of the target video, exactly as the target video shows it at that moment.

summary:
[video editing] The target video is an edited version of <Video 1>: ${said}, from the very first frame to the last, with exactly the same framing, motion, camera and timing as <Video 1>.

retention_analysis:
<Video 1> (source video editing): fully_preserved - everything the edit does not change is copied frame for frame: the people, their motion, the place and the camera.
<Picture 1> (target keyframe): fully_preserved - the target video passes through this exact frame.

detailed_description:
No added captions, titles or logos.
[Shot 1] From 00:00.000 to ${stamp((frames - 1) / 24)}, the shot follows <Video 1> exactly. At 00:00.000 the scene matches <Picture 1>. ${Said}, as in <Picture 1>, in every frame until the last.

overall_soundscape:
The sound of <Video 1>, unchanged.

non_diegetic_music:
N/A`
}
