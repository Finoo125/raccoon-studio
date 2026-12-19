import { describe, expect, test } from 'vitest'
import path from 'path'
import { exportPath } from './export-path'

const ROOT = path.resolve('/out')
const NOW = new Date(2026, 10, 29, 14, 5)
const dir = path.join(ROOT, 'video', 'VideoEditing', '2026-11-29')
const none = () => false

describe('exportPath', () => {
  test('export path', () => {
    const p = exportPath(ROOT, 'Roof: top/teaser 🎬', 'mp4', NOW, none)
    expect(p).toBe(path.join(dir, 'Roof_ top_teaser _.mp4'))
  })

  test('a taken name gets (2), then (3)', () => {
    const taken = new Set([path.join(dir, 'Teaser.mp4'), path.join(dir, 'Teaser (2).mp4')])
    expect(exportPath(ROOT, 'Teaser', 'mp4', NOW, (p) => taken.has(p))).toBe(path.join(dir, 'Teaser (3).mp4'))
  })

  test('an empty name becomes "video"', () => {
    expect(exportPath(ROOT, '  ', 'gif', NOW, none)).toBe(path.join(dir, 'video.gif'))
    expect(exportPath(ROOT, '///', 'mov', NOW, none)).toBe(path.join(dir, '___.mov'))
  })

  test('never outside the export folder', () => {
    for (const name of ['..', '../../etc/passwd', 'C:\\Windows\\x', 'a\u0000b']) {
      const p = exportPath(ROOT, name, 'mp4', NOW, none)
      expect(path.dirname(p)).toBe(dir)
    }
  })

  test('trailing dots and spaces are dropped (Windows refuses them)', () => {
    expect(exportPath(ROOT, 'Teaser. ', 'mp4', NOW, none)).toBe(path.join(dir, 'Teaser.mp4'))
  })

  test('a Windows device name gets an underscore', () => {
    expect(exportPath(ROOT, 'CON', 'mp4', NOW, none)).toBe(path.join(dir, 'CON_.mp4'))
    expect(exportPath(ROOT, 'lpt3', 'mp4', NOW, none)).toBe(path.join(dir, 'lpt3_.mp4'))
    expect(exportPath(ROOT, 'nul ', 'mp4', NOW, none)).toBe(path.join(dir, 'nul_.mp4'))
    expect(exportPath(ROOT, 'Aux.final', 'mp4', NOW, none)).toBe(path.join(dir, 'Aux.final.mp4'))
  })

  test('a long name is cut to 120 characters before the number', () => {
    const long = 'a'.repeat(200)
    expect(exportPath(ROOT, long, 'mp4', NOW, none)).toBe(path.join(dir, `${'a'.repeat(120)}.mp4`))
    const taken = (p: string) => p === path.join(dir, `${'a'.repeat(120)}.mp4`)
    expect(exportPath(ROOT, long, 'mp4', NOW, taken)).toBe(path.join(dir, `${'a'.repeat(120)} (2).mp4`))
    // A cut that ends on a space or a dot drops it, as a typed one would be.
    expect(exportPath(ROOT, `${'b'.repeat(119)} c`, 'mp4', NOW, none)).toBe(path.join(dir, `${'b'.repeat(119)}.mp4`))
  })
})
