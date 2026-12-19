import type { DerivedFiles } from '@/lib/video-edit/derive-spec'
import { PROJECT_VERSION, type ClipGrade, type MovieAsset, type MovieProject, type MovieSettings, type MovieTrack, type ProjectSound } from '@/types/movie'

export interface EditorModel {
  projectId: string
  name: string
  createdAt: string
  settings: MovieSettings
  assets: MovieAsset[]
  tracks: MovieTrack[]
  /** The whole video's sound settings; {} when none are set. */
  sound: ProjectSound
}

export interface EditorSession {
  selectedClipIds: string[]
  playheadSec: number
  isPlaying: boolean
  /** Pixels per second */
  zoom: number
  snapping: boolean
  previewQuality: 'full' | 'half'
  showSafeArea: boolean
  /** Select drags and trims; Blade cuts where clicked (B / V). */
  tool: 'select' | 'blade'
  /** Marks set with I / O, shown on the ruler. */
  markIn: number | null
  markOut: number | null
  /** The editor, or its full-width Colour workspace (spec §7). */
  view: 'edit' | 'colour'
  /** A copied grade (Copy grade); null when nothing is copied. An ungraded clip copies the default grade. */
  gradeClipboard: ClipGrade | null
  /** Before/After: the part of the monitor left of this fraction of its width shows the clip ungraded; null = off. */
  split: number | null
  /** Check this frame: ffmpeg's own rendering of a frame, shown left of the split until the frame or grade changes. */
  checkFrame: { frame: number; url: string } | null
  /** Show beats: music clips show their beats, and drags snap to them. */
  showBeats: boolean
  /**
   * Made files (spec §4.6), kept by `useDerived`: the ready ones by spec key, the keys being made, and the error of
   * each that failed. Never saved, never undone.
   */
  derived: { files: DerivedFiles; running: string[]; failed: Record<string, string> }
  /** Crop by hand on the monitor: the clip whose crop window shows over its whole picture; null = none. */
  cropping: string | null
}

/** What undo restores: the whole document, the project's shape and sound included. */
export interface EditorSnapshot {
  settings: MovieSettings
  assets: MovieAsset[]
  tracks: MovieTrack[]
  sound: ProjectSound
}

export interface EditorHistory {
  undoStack: EditorSnapshot[]
  redoStack: EditorSnapshot[]
  /** The gesture the last commit belonged to (a slider drag): more commits with it change that one undo step. */
  gesture: string | null
}

export interface ProjectSync {
  dirty: boolean
  saving: boolean
  /** The last save failed; it is being retried (the edits are kept). */
  failed: boolean
  /** Another tab or window saved this project meanwhile: autosave stops until a reload. */
  conflict: boolean
  /** The project is gone from the server (a quick edit is removed a day after its last save): nothing is retried. */
  gone?: boolean
  lastSavedAt: string | null
  /** The file's `modifiedAt` as this tab last opened or saved it: sent with each save (a stale tab is refused). */
  base: string | null
}

export interface EditorState {
  editorModel: EditorModel
  session: EditorSession
  history: EditorHistory
  projectSync: ProjectSync
}

export const MAX_UNDO = 50

export function initialEditorState(project: MovieProject): EditorState {
  return {
    editorModel: {
      projectId: project.id,
      name: project.name,
      createdAt: project.createdAt,
      settings: project.settings,
      assets: project.assets,
      tracks: project.tracks,
      sound: project.sound ?? {},
    },
    session: {
      selectedClipIds: [], playheadSec: 0, isPlaying: false, zoom: 60, snapping: true,
      previewQuality: 'full', showSafeArea: false, tool: 'select', markIn: null, markOut: null,
      view: 'edit', gradeClipboard: null, split: null, checkFrame: null, showBeats: false,
      derived: { files: {}, running: [], failed: {} }, cropping: null,
    },
    history: { undoStack: [], redoStack: [], gesture: null },
    projectSync: { dirty: false, saving: false, failed: false, conflict: false, lastSavedAt: null, base: project.modifiedAt ?? null },
  }
}

/** Rebuild a MovieProject document for persistence (and for the pure timeline functions). */
export function projectFromModel(model: EditorModel): MovieProject {
  return {
    version: PROJECT_VERSION,
    id: model.projectId,
    name: model.name,
    createdAt: model.createdAt,
    modifiedAt: new Date().toISOString(),
    settings: model.settings,
    assets: model.assets,
    tracks: model.tracks,
    ...(Object.keys(model.sound).length > 0 ? { sound: model.sound } : {}),
  }
}
