import type { VideoGenerationParams } from '@/types/video-workflow'
import type { VideoEditTask } from '@/lib/workflows/video-edit-tasks'
import { MAX_VERSIONS, versionSeeds } from './edit-versions'
import { stepForFile, type EditHistory } from './edit-history'

/**
 * The jobs one Generate press on Edit Video queues: one for a tool, else 1–4
 * versions on seeds base…base+N−1. Each carries the group it belongs to and the
 * clip it was made from, so the canvas can keep one (or offer Pick a version).
 *
 * `editVideoTask` is left as the form holds it: a job from before tasks (reloaded
 * by Regenerate) has none, and must render the graph it rendered then.
 */
export function editVideoJobs(p: VideoGenerationParams, task: VideoEditTask, baseSeed: number, groupId: string): VideoGenerationParams[] {
  const n = task.tool ? 1 : Math.min(MAX_VERSIONS, Math.max(1, p.versions ?? 1))
  // Without the key, not just empty: Regenerate lays a job over the form, whose words for other tasks must survive it.
  const own = { ...p }
  delete own.editWords
  return versionSeeds(baseSeed, n).map((seed) => ({ ...own, seed, seedHunt: false, editGroup: groupId, editFrom: p.editSource }))
}

/**
 * Recent's "Edit this clip". A clip made from a step of this History and not kept yet (an unkept
 * version) becomes the next step, hung on the step it was made from; any other clip is simply set
 * as the clip to edit (the form's sync then starts a new History, or goes to the step holding it).
 */
export function editClipAction(h: EditHistory, source: string, madeFrom: string | undefined): { kind: 'continue'; from: string } | { kind: 'set' } {
  return madeFrom && stepForFile(h, madeFrom) && !stepForFile(h, source) ? { kind: 'continue', from: madeFrom } : { kind: 'set' }
}
