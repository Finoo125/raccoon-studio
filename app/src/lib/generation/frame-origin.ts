import type { EditHistory, EditStep } from './edit-history'
import type { StudioPrefill } from './studio-store'
import type { GenerationParams } from '@/types/workflow'
import { editTaskPrompt } from '@/lib/workflows/edit-tasks'

/**
 * Follow an edited frame's round trip (spec 2026-11-30-edit-video-new-tasks-design.md, part 3). Edit Video's "Edit the
 * first frame" opens Edit Image on the clip's frame 0; Edit Image stamps the frame it uploaded with the clip it came
 * from. While the current History step is that frame or descends from it, Edit Image offers "Use in Edit Video".
 * The stamp lives in its own store (per browser, a reload keeps it), so Edit Image's History is untouched.
 */
export interface FrameOrigin {
  /** The clip the frame was taken from, as Edit Video names it (`editSource`). */
  clip: string
}

export const FRAME_ORIGINS_KEY = 'raccoon-studio:edit-frame-origins'
const CAP = 50

function read(): [string, FrameOrigin][] {
  try {
    const v = JSON.parse(localStorage.getItem(FRAME_ORIGINS_KEY) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

/** Stamp an uploaded frame (its input file) with its clip; the newest 50 are kept. */
export function stampFrame(file: string, origin: FrameOrigin): void {
  try {
    const kept = read().filter(([f]) => f !== file)
    localStorage.setItem(FRAME_ORIGINS_KEY, JSON.stringify([...kept, [file, origin]].slice(-CAP)))
  } catch {
    /* quota, unavailable — the button just does not show */
  }
}

export function originOf(file: string): FrameOrigin | undefined {
  return read().find(([f]) => f === file)?.[1]
}

/** Every stamp, read once: a lookup for a walk over the History (originOf parses the store on each call). */
export function frameOrigins(): (file: string) => FrameOrigin | undefined {
  const all = new Map(read())
  return (file) => all.get(file)
}

/** The steps from the current one back to the root, current first (a cap-dropped parent ends the walk). */
function lineage(h: EditHistory): EditStep[] {
  const byId = new Map(h.steps.map((s) => [s.id, s]))
  const out: EditStep[] = []
  for (let s = h.currentId ? byId.get(h.currentId) : undefined; s && !out.includes(s); s = s.parentId ? byId.get(s.parentId) : undefined) out.push(s)
  return out
}

/** The current step, or its nearest ancestor, whose picture carries a stamp. */
export function stampedStep(h: EditHistory, origin: (file: string) => FrameOrigin | undefined): EditStep | undefined {
  return lineage(h).find((s) => origin(s.file))
}

/** The steps after `from` up to the current one, oldest first. */
const since = (h: EditHistory, from: EditStep) => {
  const line = lineage(h)
  return line.slice(0, line.indexOf(from)).reverse()
}

/**
 * What changed: each step's rendered instruction since the stamp, in order (Edit Image's composed task instruction and
 * words: `editTaskPrompt`). A tool (Upscale, Cut out), an upload, Continue from this or a job no longer in the queue
 * history adds nothing.
 */
export function roundTripWords(h: EditHistory, from: EditStep, paramsOf: (jobId: string) => GenerationParams | undefined): string {
  return since(h, from)
    .map((s) => (s.jobId ? paramsOf(s.jobId) : undefined))
    .map((p) => (p ? editTaskPrompt(p).trim() : ''))
    .filter(Boolean)
    .join(' ')
}

/** Why the current step cannot go back, or null: a step since the stamp changed the frame's shape. */
export function roundTripProblem(h: EditHistory, from: EditStep, paramsOf: (jobId: string) => GenerationParams | undefined): string | null {
  const reshaped = since(h, from).some((s) => s.pad || (s.jobId && paramsOf(s.jobId)?.editPad))
  return reshaped ? "Expand and New shape change the frame's shape; the clip cannot follow them." : null
}

/** Edit Video on the origin clip with Follow an edited frame, the picture as its first frame, the words carried back. */
export function followFramePrefill(clip: string, frame: string, words: string): StudioPrefill {
  return {
    workflowId: 'minimax-h3',
    params: {
      videoModel: 'minimax-h3',
      mode: 'edit',
      editVideoTask: 'follow-frame',
      editKind: 'vfx',
      editSource: clip,
      // Read again: the user may have opened another clip meanwhile.
      editSourceWidth: undefined, editSourceHeight: undefined, editSourceFrames: undefined, editSourceHasAudio: undefined, editSourceFps: undefined,
      editFirstFrame: frame,
      // No instruction since the stamp (the frame itself, only tools): the words typed on Edit Video stay.
      ...(words ? { prompt: words } : {}),
    },
  }
}
