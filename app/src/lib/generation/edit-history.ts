'use client'

import { embedKey } from '@/lib/embed'
import { create } from 'zustand'
import { v4 as uuidv4 } from 'uuid'
import type { Pad } from '@/lib/workflows/edit-tasks'

/**
 * Edit Image's History: the kept steps of one picture. The current step IS
 * picture 1 of the edit form (spec 2026-11-24 part 1), so keeping a result makes
 * it the picture to edit. Steps are only ever appended (an edit from an older
 * step lands at the end), capped at HISTORY_CAP, stored per browser.
 * Edit Video keeps its own History of clips the same way (its own key and store).
 */
export const EDIT_HISTORY_KEY = 'raccoon-studio:edit-history'
export const EDIT_VIDEO_HISTORY_KEY = 'raccoon-studio:edit-video-history'
export const HISTORY_CAP = 50

export interface EditStep {
  id: string
  /** ComfyUI input-folder file name (what picture 1 holds). */
  file: string
  label: string
  /** The step this one was made from; absent for Original, or dropped by the cap. */
  parentId?: string
  /** The queue job that made it, for Copy seed / Regenerate. */
  jobId?: string
  /** Expand / New shape's border, so Before / After places the parent inside it after the job is gone. */
  pad?: Pad
  /** Seconds: a Cut step's start inside its parent, so Before / After shows the same moment. */
  startInParent?: number
}

export interface EditHistory {
  steps: EditStep[]
  currentId: string | null
  /**
   * Edit Video only: the Video Editing clip this History's clip came from (Edit with AI). While set, a result can be
   * put back there. On the History, not a step: the step cap drops old steps.
   */
  videoEditing?: VideoEditingHandle
}

/** Which project and clip an Edit with AI round trip belongs to. */
export interface VideoEditingHandle { projectId: string; clipId: string }

export const EMPTY_HISTORY: EditHistory = { steps: [], currentId: null }

export function startHistory(file: string, id: string, videoEditing?: VideoEditingHandle): EditHistory {
  return { steps: [{ id, file, label: 'Original' }], currentId: id, ...(videoEditing ? { videoEditing } : {}) }
}

export function appendSteps(h: EditHistory, steps: EditStep[], currentId: string): EditHistory {
  return { ...h, steps: [...h.steps, ...steps].slice(-HISTORY_CAP), currentId }
}

export function goTo(h: EditHistory, id: string): EditHistory {
  return h.steps.some((s) => s.id === id) ? { ...h, currentId: id } : h
}

export function stepBy(h: EditHistory, delta: -1 | 1): EditHistory {
  const i = h.steps.findIndex((s) => s.id === h.currentId)
  if (i < 0) return h
  const next = h.steps[Math.min(h.steps.length - 1, Math.max(0, i + delta))]
  return { ...h, currentId: next.id }
}

export function currentStep(h: EditHistory): EditStep | undefined {
  return h.steps.find((s) => s.id === h.currentId)
}

/** The newest step holding this file. */
export function stepForFile(h: EditHistory, file: string): EditStep | undefined {
  return h.steps.findLast((s) => s.file === file)
}

export function parentStep(h: EditHistory, step: EditStep): EditStep | undefined {
  return step.parentId ? h.steps.find((s) => s.id === step.parentId) : undefined
}

/** "from 2" on a step made from any step but the one before it (an edit of an older step lands at the end); else null. */
export function branchedFrom(h: EditHistory, i: number): string | null {
  const parent = h.steps.findIndex((s) => s.id === h.steps[i].parentId)
  return parent < 0 || parent === i - 1 ? null : `from ${parent === 0 ? h.steps[0].label : parent}`
}

export type PictureOneSync =
  | { kind: 'none' }
  | { kind: 'start'; file: string }
  | { kind: 'clear' }
  | { kind: 'goto'; id: string }
  | { kind: 'follow'; file: string }

/**
 * Who moved, the form or the history? `last` is what the caller saw last time.
 * A changed picture 1 is the user's act (upload, Gallery, Regenerate) and wins;
 * otherwise a moved history makes the form follow.
 */
export function syncPictureOne(
  h: EditHistory,
  last: { pictureOne?: string; currentFile?: string },
  pictureOne: string | undefined,
): PictureOneSync {
  const currentFile = currentStep(h)?.file
  if (pictureOne !== last.pictureOne) {
    if (pictureOne === undefined) return { kind: 'clear' }
    if (pictureOne === currentFile) return { kind: 'none' }
    const step = stepForFile(h, pictureOne)
    return step ? { kind: 'goto', id: step.id } : { kind: 'start', file: pictureOne }
  }
  if (currentFile !== undefined && currentFile !== last.currentFile && currentFile !== pictureOne) {
    return { kind: 'follow', file: currentFile }
  }
  return { kind: 'none' }
}

/**
 * What the sync saw once `action` is done, taken from `h` — the History it decided on — and the action itself, never
 * from the live store: a step kept in between must still read as a change next time, so picture 1 follows it.
 */
export function syncSeenAfter(h: EditHistory, action: PictureOneSync, pictureOne: string | undefined): { pictureOne?: string; currentFile?: string } {
  if (action.kind === 'start') return { pictureOne, currentFile: action.file }
  if (action.kind === 'clear') return { pictureOne, currentFile: undefined }
  if (action.kind === 'goto') return { pictureOne, currentFile: h.steps.find((s) => s.id === action.id)?.file }
  const currentFile = currentStep(h)?.file
  return { pictureOne: action.kind === 'follow' ? action.file : pictureOne, currentFile }
}

interface EditHistoryState {
  history: EditHistory
  hydrated: boolean
  /** Version groups whose Pick a version view was closed (this session only). */
  dismissed: string[]
  /** "Try N more" waiting for the form, which clears it once the versions are queued (or failed). */
  tryMore: { seed: number; versions: number } | null
  /** The History a new or removed picture 1 replaced, until Undo or the next replace (this session only). */
  previous: EditHistory | null
  hydrate(): void
  /** A new History from this clip; `videoEditing` when it came from Video Editing (Edit with AI), else none. */
  start(file: string, videoEditing?: VideoEditingHandle): void
  /** The round trip's handle on the History as it is (the clip it came with was already the current step). */
  setVideoEditing(handle: VideoEditingHandle | undefined): void
  clear(): void
  goTo(id: string): void
  back(): void
  forward(): void
  keep(entries: { jobId: string; file: string; label: string; pad?: Pad; startInParent?: number }[], fromFile: string, currentJobId: string): void
  dismiss(groupId: string): void
  requestTryMore(request: { seed: number; versions: number }): void
  tryMoreDone(): void
  restorePrevious(): void
  /** A picture from Recent edits becomes the next step: made from `fromFile` when this History has it. */
  continueWith(file: string, label: string, fromFile?: string, pad?: Pad, startInParent?: number): void
}

function save(key: string, history: EditHistory) {
  try {
    // Film Studio's frame keeps its own History (lib/embed.ts).
    localStorage.setItem(embedKey(key), JSON.stringify(history))
  } catch {
    /* quota, unavailable or server — non-fatal */
  }
}

function load(key: string): EditHistory {
  try {
    const raw = localStorage.getItem(embedKey(key))
    const h = raw ? (JSON.parse(raw) as EditHistory) : null
    return h && Array.isArray(h.steps) ? h : EMPTY_HISTORY
  } catch {
    return EMPTY_HISTORY
  }
}

/** One History store, saved under `key`: Edit Image's pictures, Edit Video's clips. */
export const createEditHistoryStore = (key: string) => create<EditHistoryState>((set, get) => {
  const update = (history: EditHistory) => {
    save(key, history)
    set({ history })
  }
  return {
    history: EMPTY_HISTORY,
    hydrated: false,
    dismissed: [],
    tryMore: null,
    previous: null,
    hydrate: () => {
      if (!get().hydrated) set({ history: load(key), hydrated: true })
    },
    start: (file, videoEditing) => {
      set({ previous: get().history })
      update(startHistory(file, uuidv4(), videoEditing))
    },
    setVideoEditing: (handle) => {
      const { videoEditing: _old, ...rest } = get().history
      update(handle ? { ...rest, videoEditing: handle } : rest)
    },
    clear: () => {
      set({ previous: get().history })
      update(EMPTY_HISTORY)
    },
    restorePrevious: () => {
      const previous = get().previous
      if (!previous) return
      set({ previous: null })
      update(previous)
    },
    goTo: (id) => update(goTo(get().history, id)),
    back: () => update(stepBy(get().history, -1)),
    forward: () => update(stepBy(get().history, 1)),
    keep: (entries, fromFile, currentJobId) => {
      const h = get().history
      // Made from a picture this History no longer has (a new picture 1 arrived while it uploaded): not ours.
      const parentId = stepForFile(h, fromFile)?.id
      if (!parentId) return
      const steps = entries
        .filter((e) => !h.steps.some((s) => s.jobId === e.jobId))
        .map((e) => ({
          id: uuidv4(), file: e.file, label: e.label, parentId, jobId: e.jobId,
          ...(e.pad ? { pad: e.pad } : {}), ...(e.startInParent !== undefined ? { startInParent: e.startInParent } : {}),
        }))
      const current = steps.find((s) => s.jobId === currentJobId) ?? steps[steps.length - 1]
      if (current) update(appendSteps(h, steps, current.id))
    },
    continueWith: (file, label, fromFile, pad, startInParent) => {
      const h = get().history
      if (!h.currentId) return update(startHistory(file, uuidv4()))
      const from = fromFile ? stepForFile(h, fromFile) : undefined
      const id = uuidv4()
      // The border (and a cut's start) was measured on `fromFile`: hung on another step, it would place that one wrongly.
      update(appendSteps(h, [{
        id, file, label, parentId: from?.id ?? h.currentId,
        ...(pad && from ? { pad } : {}), ...(startInParent !== undefined && from ? { startInParent } : {}),
      }], id))
    },
    dismiss: (groupId) => set((s) => ({ dismissed: [...s.dismissed, groupId] })),
    requestTryMore: (tryMore) => set({ tryMore }),
    tryMoreDone: () => set({ tryMore: null }),
  }
})

export const useEditHistory = createEditHistoryStore(EDIT_HISTORY_KEY)
export const useEditVideoHistory = createEditHistoryStore(EDIT_VIDEO_HISTORY_KEY)
