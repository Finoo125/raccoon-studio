import { describe, expect, it } from 'vitest'
import { recentFor, RECENT_LIMIT } from './recent-store'
import type { GalleryImage } from '@/types/gallery'

const img = (id: string, preset?: string) => ({ id, url: `/${id}.png`, metadata: preset ? { preset } : {} }) as GalleryImage

describe('recentFor', () => {
  // Review Focus 4: unstamped pictures and removed presets count as Generate pictures.
  it('each page shows its own pictures; unstamped ones and removed presets go to Generate', () => {
    const all = [img('a', 'qwen21-edit'), img('b', 'krea2-turbo'), img('c'), img('d', 'ernie-turbo')]
    expect(recentFor(all, 'edit').map((i) => i.id)).toEqual(['a'])
    expect(recentFor(all, 'image').map((i) => i.id)).toEqual(['b', 'c', 'd'])
  })

  it('caps at RECENT_LIMIT after filtering, so edits beyond the newest 25 pictures still show', () => {
    const all = [...Array.from({ length: 30 }, (_, i) => img(`g${i}`, 'krea2-turbo')), img('e', 'qwen21-edit')]
    expect(recentFor(all, 'edit').map((i) => i.id)).toEqual(['e'])
    expect(recentFor(all, 'image')).toHaveLength(RECENT_LIMIT)
  })
})
