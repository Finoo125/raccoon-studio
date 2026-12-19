'use client'

import { create } from 'zustand'
import {
  EDIT_VIDEO_GROW_DEFAULT,
  EDIT_VIDEO_SOFT_DEFAULT,
  keysSignature,
  MAX_MARK_KEYS,
  type MarkKey,
  type MarkSize,
  type MarkTrack,
} from '@/lib/video/edit-marks'

/**
 * Edit Video's marks (spec 2026-11-29-edit-video-mark-area-design.md): the keys of the clip on the canvas,
 * its follow, and the settings stamped on a marked job. Not saved: a mark lives as long as its clip, and a
 * marked job brings its own back on Regenerate. The live mask layer itself is Edit Image's `useEditMask`.
 */
interface EditVideoMarksState {
  /** The clip the keys belong to (its `editSource`). */
  clip: string | null
  keys: MarkKey[]
  track: MarkTrack | null
  /** Follow it: on = SAM 3.1 follows the mark, off = the mark stays where it was drawn. */
  follow: boolean
  grow: number
  soft: number
  /** A follow job is running. */
  following: boolean
  /** The frame open for marking, on its clip: its strokes are no key until it is left. */
  open: { file: string; frame: number } | null
  /** The panel asked for mark mode (Marked area picked with nothing marked); the canvas opens it and clears this. */
  markAsk: boolean
  /** A different clip clears the keys and the follow. */
  setClip(clip: string | null): void
  /**
   * Adds a key, replacing one on the same frame; a key past the limit is refused. Both take the clip the frame was
   * opened on: a key saved after an upload lands nowhere once the History has moved to another clip.
   */
  putKey(key: MarkKey, clip: string | null): void
  removeKey(frame: number, clip: string | null): void
  setTrack(track: MarkTrack | null): void
  set(patch: Partial<Pick<EditVideoMarksState, 'follow' | 'grow' | 'soft' | 'following' | 'keys' | 'track' | 'open' | 'markAsk'>>): void
}

export const useEditVideoMarks = create<EditVideoMarksState>((set, get) => ({
  clip: null,
  keys: [],
  track: null,
  follow: true,
  grow: EDIT_VIDEO_GROW_DEFAULT,
  soft: EDIT_VIDEO_SOFT_DEFAULT,
  following: false,
  open: null,
  markAsk: false,
  setClip: (clip) => {
    if (get().clip !== clip) set({ clip, keys: [], track: null })
  },
  putKey: (key, clip) => {
    if (get().clip !== clip) return
    const rest = get().keys.filter((k) => k.frame !== key.frame)
    if (rest.length >= MAX_MARK_KEYS) return
    set({ keys: [...rest, key].sort((a, b) => a.frame - b.frame) })
  },
  removeKey: (frame, clip) => {
    if (get().clip === clip) set({ keys: get().keys.filter((k) => k.frame !== frame) })
  },
  setTrack: (track) => set({ track }),
  set: (patch) => set(patch),
}))

/** The follow on hand is the one the current keys, follow switch and clip made, at the size the edit renders. */
export function trackFresh(s: Pick<EditVideoMarksState, 'track' | 'keys' | 'follow' | 'clip'>, size: MarkSize | null): boolean {
  return !!s.track && s.track.signature === keysSignature(s.keys, s.follow, s.clip, size)
}

/** A frame of the clip on the canvas is open for marking. */
export function markOpen(s: Pick<EditVideoMarksState, 'open' | 'clip'>): boolean {
  return !!s.open && s.open.file === s.clip
}
