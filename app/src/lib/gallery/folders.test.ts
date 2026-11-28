import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { dateKeyOf, buildFolders, PRESET_FOLDERS, presetChoices } from './folders'
import type { GalleryImage } from '@/types/gallery'

function img(partial: Partial<GalleryImage> & { id: string }): GalleryImage {
  return {
    filename: `${partial.id}.png`,
    subfolder: 'images/ZIT/2026-06-12',
    url: '/u',
    thumbnailUrl: '/t',
    createdAt: '2026-06-12T10:00:00.000Z',
    metadata: {},
    favorite: false,
    ...partial,
  }
}

describe('dateKeyOf', () => {
  it('uses the date-folder segment of the subfolder', () => {
    expect(dateKeyOf(img({ id: 'a', subfolder: 'images/ZIT/2026-06-12' }))).toBe('2026-06-12')
  })

  it('falls back to the createdAt day when no date segment exists', () => {
    expect(
      dateKeyOf(img({ id: 'b', subfolder: 'images/ZIT', createdAt: '2026-05-01T09:00:00.000Z' })),
    ).toBe('2026-05-01')
  })

  it('keeps a non-date folder name as-is (e.g. the literal %date% bug folder)', () => {
    const key = dateKeyOf(img({ id: 'c', subfolder: 'images/ZIT/%date:yyyy-MM-dd%' }))
    expect(key).toBe('%date:yyyy-MM-dd%')
  })
})

describe('buildFolders', () => {
  it('groups images by date and counts them', () => {
    const folders = buildFolders([
      img({ id: 'a', subfolder: 'images/ZIT/2026-06-12' }),
      img({ id: 'b', subfolder: 'images/KREA2/2026-06-12' }),
      img({ id: 'c', subfolder: 'images/ZIT/2026-06-11' }),
    ])
    expect(folders).toHaveLength(2)
    expect(folders.find((f) => f.key === '2026-06-12')?.count).toBe(2)
    expect(folders.find((f) => f.key === '2026-06-11')?.count).toBe(1)
  })

  it('sorts folders newest-first', () => {
    const folders = buildFolders([
      img({ id: 'a', subfolder: 'images/ZIT/2026-06-10' }),
      img({ id: 'b', subfolder: 'images/ZIT/2026-06-12' }),
      img({ id: 'c', subfolder: 'images/ZIT/2026-06-11' }),
    ])
    expect(folders.map((f) => f.key)).toEqual(['2026-06-12', '2026-06-11', '2026-06-10'])
  })

  it('uses the newest image in a date as the cover thumbnail', () => {
    const folders = buildFolders([
      img({ id: 'old', subfolder: 'images/ZIT/2026-06-12', createdAt: '2026-06-12T08:00:00.000Z', thumbnailUrl: '/old' }),
      img({ id: 'new', subfolder: 'images/ZIT/2026-06-12', createdAt: '2026-06-12T20:00:00.000Z', thumbnailUrl: '/new' }),
    ])
    expect(folders[0].cover.thumbnailUrl).toBe('/new')
  })

  it('formats a parseable key as a friendly label, else keeps it raw', () => {
    const folders = buildFolders([
      img({ id: 'a', subfolder: 'images/ZIT/2026-06-12' }),
      img({ id: 'b', subfolder: 'images/ZIT/%date:yyyy-MM-dd%' }),
    ])
    expect(folders.find((f) => f.key === '2026-06-12')?.label).toMatch(/2026/)
    expect(folders.find((f) => f.key === '2026-06-12')?.label).not.toBe('2026-06-12')
    expect(folders.find((f) => f.key === '%date:yyyy-MM-dd%')?.label).toBe('%date:yyyy-MM-dd%')
  })

  it('returns an empty array for no images', () => {
    expect(buildFolders([])).toEqual([])
  })

  it('groups video items by their date segment, the clip as cover', () => {
    const folders = buildFolders([
      img({ id: 'v', media: 'video', subfolder: 'video/LTX23/2026-06-13', thumbnailUrl: '/api/gallery/video?x' }),
    ])
    expect(folders).toHaveLength(1)
    expect(folders[0].key).toBe('2026-06-13')
    expect(folders[0].cover.media).toBe('video')
    expect(folders[0].cover.thumbnailUrl).toBe('/api/gallery/video?x')
  })
})

describe('the model filter', () => {
  // Every save folder the app writes into (a node's filename_prefix, Film Studio's uploads) must be a choice,
  // or that model's pictures can't be filtered: the filter offered only Anima and Z-Image until 2.1.
  it('lists every image and video folder the app saves into', () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) walk(p)
        else if (/\.(ts|tsx|json)$/.test(e.name) && !/\.test\./.test(e.name)) files.push(p)
      }
    }
    walk(path.join(__dirname, '..', '..'))
    walk(path.join(__dirname, '..', '..', '..', 'workflows'))
    const used = { image: new Set<string>(), video: new Set<string>() }
    for (const f of files) {
      for (const [, kind, folder] of fs.readFileSync(f, 'utf8').matchAll(/['"`](images|video)\/([A-Za-z0-9_]+)\//g)) {
        used[kind === 'images' ? 'image' : 'video'].add(folder)
      }
    }
    expect(used.image.size).toBeGreaterThan(5)
    for (const media of ['image', 'video'] as const) {
      const listed = PRESET_FOLDERS[media].map(([folder]) => folder)
      expect([...used[media]].filter((f) => !listed.includes(f)), media).toEqual([])
    }
  })

  it('offers every known folder first, then the other folders the gallery holds', () => {
    const choices = presetChoices('image', ['KLEIN', 'Film-the-prototype', undefined, 'Film-the-prototype', 'COMPARE'])
    expect(choices.slice(0, PRESET_FOLDERS.image.length)).toEqual(PRESET_FOLDERS.image)
    expect(choices.slice(PRESET_FOLDERS.image.length)).toEqual([['COMPARE', 'COMPARE'], ['Film-the-prototype', 'Film-the-prototype']])
    expect(presetChoices('video', [])).toEqual(PRESET_FOLDERS.video)
  })
})
