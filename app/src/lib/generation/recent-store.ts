'use client'

import { create } from 'zustand'
import type { GalleryImage } from '@/types/gallery'
import { pageOf, type ImagePage } from '@/lib/workflows/preset-families'

/** How many of the most recent gallery images a picture page's rail shows. */
export const RECENT_LIMIT = 25

interface RecentImagesState {
  images: GalleryImage[]
  loadedOnce: boolean
  /**
   * Pull the latest images from the on-disk gallery so the rail survives reloads
   * and shows results from every session. `force` rescans (used after a new
   * generation lands a file on disk).
   */
  refresh(force?: boolean): Promise<void>
}

export const useRecentImagesStore = create<RecentImagesState>((set) => ({
  images: [],
  loadedOnce: false,
  async refresh(force = false) {
    try {
      const res = await fetch(`/api/gallery?sort=newest${force ? '&refresh=true' : ''}`, {
        cache: 'no-store',
      })
      const data = (await res.json()) as { images: GalleryImage[] }
      // The whole list: each page filters its own pictures out of it (recentFor).
      set({ images: data.images, loadedOnce: true })
    } catch {
      set({ loadedOnce: true })
    }
  },
}))

/**
 * A page's rail: its own pictures, by the preset stamped into each (edits on Edit
 * Image, the rest on Generate; unstamped and removed presets count as Generate),
 * newest first, at most RECENT_LIMIT. Filtered before the cap, so edits older
 * than the newest 25 pictures still show.
 */
export function recentFor(images: GalleryImage[], page: ImagePage): GalleryImage[] {
  return images.filter((i) => pageOf(i.metadata.preset) === page).slice(0, RECENT_LIMIT)
}
