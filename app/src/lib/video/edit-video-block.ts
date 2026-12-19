import type { VideoGenerationParams } from '@/types/video-workflow'
import { videoTaskClipProblem, videoTaskInputProblem, type VideoEditTask } from '@/lib/workflows/video-edit-tasks'
import { viggleCardProblem, viggleClipProblem } from '@/lib/workflows/h3-follow-frame'
import { editBlockReason, editInstallReason } from './edit-source'

/**
 * Why Edit Video cannot run this task on this clip yet, or null. One reader for
 * the Generate button, its toast and the facts line (spec 2026-11-28, Part 1):
 * the clip, then what the task needs installed, then whether the clip fits the
 * task, whether this H3 version offers it, and its words and picture.
 */
/** The canvas's mark, as Generate needs to know it (spec 2026-11-29, Mark an area). */
export interface MarkState {
  /** Some frame is marked. */
  marked: boolean
  /** A follow exists for this clip. */
  followed: boolean
  /** That follow is the one the current keys, follow switch and clip made. */
  fresh: boolean
  /** A follow job is running. */
  following: boolean
  /** The follow found the mark on no frame but the marked ones. */
  lostEverywhere: boolean
  /** A frame is open for marking: its strokes are not in the follow yet. */
  open: boolean
}

/**
 * Swap person's `editFaceChecked` once its picture's face check answered WITHOUT a usable face (none found, the check
 * failed, or no swap node): the render goes, with no face swap afterwards. Never equal to a filename (a colon), so the
 * builder's `editFaceChecked === file` never swaps on it.
 */
export const faceCheckedNone = (file: string) => `none:${file}`

/** Swap person's face check has not answered for its picture yet: the swap afterwards would be silently left out. */
export function faceCheckPending(p: Pick<VideoGenerationParams, 'editPictures' | 'editFaceChecked'>): boolean {
  const file = p.editPictures?.[0]
  return !!file && p.editFaceChecked !== file && p.editFaceChecked !== faceCheckedNone(file)
}

/** Why a marked render cannot go yet, or null; only for a task that offers Marked area. */
function markReason(p: VideoGenerationParams, task: VideoEditTask, m: MarkState | undefined): string | null {
  if (p.editWhere !== 'area' || task.where === 'whole') return null
  if (m?.following) return 'Following the mark…'
  if (m && !m.marked) return 'Mark an area on the clip first'
  if (m?.open) return 'Press Done on the frame you are marking first'
  if (m && !m.followed) return 'Press Follow it to follow the mark through the clip'
  if (m && !m.fresh) return 'The mark changed: press Follow it'
  if (m?.lostEverywhere) return 'The mark is lost on every frame: mark it again or turn Follow it off'
  // The form renders Exactly with no first frame under Marked area; a job that carries either anyway is refused.
  if (p.editFollow === 'loose' || p.editFirstFrame) return 'Not with a marked area'
  return null
}

export function editVideoBlockReason(
  p: VideoGenerationParams,
  task: VideoEditTask,
  s: { clipError?: string | null; cutFrames?: number | null; install: Parameters<typeof editInstallReason>[1]; mark?: MarkState; vramGb?: number | null },
): string | null {
  // A clip over 15.5 s is what Cut is for; every other task hears "cut a part first".
  const long = (p.editSourceFrames ?? 0) > 372
  const clip = task.id === 'cut' && long && !s.clipError ? null : editBlockReason(p, s.clipError)
  if (clip) return clip
  if (!task.tool) {
    const install = editInstallReason(p, s.install)
    if (install) return install
  }
  const fit = videoTaskClipProblem(task, { frames: p.editSourceFrames!, fps: p.editSourceFps, width: p.editSourceWidth!, height: p.editSourceHeight! })
  if (fit) return fit
  // Viggle's own bounds (spec 2026-11-30 part 3): its node's lengths, and the cards its bypass LoRA ran on.
  if (task.firstFrame && p.editVideoTask === 'follow-frame' && p.editEngine === 'viggle' && p.editFollow !== 'loose') {
    const viggle = viggleClipProblem(p.editSourceFrames!) ?? viggleCardProblem(s.vramGb ?? null)
    if (viggle) return viggle
  }
  const offer = task.offers[p.h3Checkpoint ?? 'base']
  if (!task.tool && offer !== true) return offer
  const mark = markReason(p, task, s.mark)
  if (mark) return mark
  const input = videoTaskInputProblem(task, p)
  if (input) return input
  if (task.id === 'swap-person' && faceCheckPending(p)) return 'Checking the picture for a face…'
  if (task.id === 'cut' && !s.cutFrames) return 'Drag the two handles under the clip to the part you want to keep.'
  return null
}
