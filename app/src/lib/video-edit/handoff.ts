/**
 * Ways into Video Editing (spec §7 "Projects and ways in", "Edit with AI"): the page that sends clips writes a
 * hand-off for the project and navigates to its editor; the open editor takes it (once) and makes the change itself,
 * so the server never writes a project an editor tab is autosaving. Per browser tab (`sessionStorage`).
 */
export interface Handoff {
  /** Clips (and pictures) to put at the end of the timeline, in this order: output-relative or absolute paths. */
  add?: string[]
  /** Files already imported into the project (a quick edit's upload from disk), put before `add`. */
  assets?: import('@/types/movie').MovieAsset[]
  /** Edit with AI's way back: this clip's media becomes the file at `path` (Put back in Video Editing). */
  replace?: { clipId: string; path: string }
  /** The way in made this project for these clips: if none of them can be added, the empty project goes again. */
  fresh?: true
}

export const handoffKey = (projectId: string) => `raccoon-studio:video-editing-handoff:${projectId}`

export function writeHandoff(projectId: string, h: Handoff) {
  sessionStorage.setItem(handoffKey(projectId), JSON.stringify(h))
}

/** The project's hand-off, removed as it is read: a second read (StrictMode's double mount, a reload) finds none. */
export function takeHandoff(projectId: string): Handoff | null {
  const raw = sessionStorage.getItem(handoffKey(projectId))
  if (raw === null) return null
  sessionStorage.removeItem(handoffKey(projectId))
  try {
    return JSON.parse(raw) as Handoff
  } catch {
    return null
  }
}
