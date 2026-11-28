'use client'

import { create } from 'zustand'
import type { Box } from './mask-area'
import { EDIT_GROW_DEFAULT, EDIT_SOFT_DEFAULT } from '@/lib/workflows/edit-area'

export interface MaskExport {
  /** White-on-black PNG at picture 1's natural size. */
  blob: Blob
  /** The crop the area edit renders. */
  box: Box
}

/** What the mask layer on the canvas offers the toolbar and the form. */
export interface MaskLayerActions {
  /** null: nothing marked; 'all': every pixel marked, so the edit is a whole-picture one. */
  exportMask(): Promise<MaskExport | 'all' | null>
  invert(): void
  clear(): void
}

interface EditMaskState {
  /** Something is marked on picture 1. */
  marked: boolean
  /** Click to select is waiting for SAM 3. */
  selecting: boolean
  /** A SAM 3 checkpoint is installed; null until asked, or when ComfyUI cannot be asked. */
  samReady: boolean | null
  grow: number
  soft: number
  layer: MaskLayerActions | null
  /** A prefilled job's mask (ComfyUI input file) for the layer on `image` to paint in (`restorableMark`). */
  restore: { image: string; mask: string } | null
  set(patch: Partial<Pick<EditMaskState, 'marked' | 'selecting' | 'samReady' | 'grow' | 'soft' | 'layer' | 'restore'>>): void
}

/**
 * Edit Image's mark (spec 2026-11-24 part 2): the canvas's mask layer registers here, the toolbar
 * calls Invert/Clear through it, and the form exports the mask at Generate. Grow and Soft edge live
 * here for the session (defaults 8 / 12 px).
 */
export const useEditMask = create<EditMaskState>((set) => ({
  marked: false,
  selecting: false,
  samReady: null,
  grow: EDIT_GROW_DEFAULT,
  soft: EDIT_SOFT_DEFAULT,
  layer: null,
  restore: null,
  set: (patch) => set(patch),
}))
