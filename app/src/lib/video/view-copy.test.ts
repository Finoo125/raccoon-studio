import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildViewCopyArgs, pruneViewCopies, viewCopyName, VIEW_COPY_MAX_AGE_MS } from './view-copy'

describe('view copy', () => {
  it('makes a light H.264 copy that keeps the clip\'s timing', () => {
    const a = buildViewCopyArgs('in.mov', 'out.part.mp4')
    expect(a).toContain('libx264'); expect(a).toContain('yuv420p'); expect(a).not.toContain('-r'); expect(a.at(-1)).toBe('out.part.mp4')
  })
  it('names a copy by the clip and its file stamp', () => {
    const ref = { filename: 'IMG_1.MOV', subfolder: '', type: 'input' }
    expect(viewCopyName(ref, 10, 5)).toBe(viewCopyName(ref, 10, 5)); expect(viewCopyName(ref, 10, 6)).not.toBe(viewCopyName(ref, 10, 5))
    expect(viewCopyName(ref, 10, 5)).toMatch(/^[0-9a-f]{16}\.mp4$/)
  })
})

describe('pruneViewCopies', () => {
  it('deletes only files in the folder unused past the age, never a fresh copy, a part being written or anything outside', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'view-copy-'))
    try {
      const dir = path.join(root, 'edit-video-view')
      fs.mkdirSync(path.join(dir, 'sub'), { recursive: true })
      const now = Date.now()
      const old = new Date(now - VIEW_COPY_MAX_AGE_MS - 60_000)
      const put = (p: string, t?: Date) => { fs.writeFileSync(p, 'x'); if (t) fs.utimesSync(p, t, t) }
      put(path.join(dir, 'old.mp4'), old)
      put(path.join(dir, 'fresh.mp4'))
      put(path.join(dir, 'writing.part.mp4'))
      put(path.join(dir, 'sub', 'deep.mp4'), old)
      put(path.join(root, 'outside.mp4'), old)
      pruneViewCopies(dir, VIEW_COPY_MAX_AGE_MS, now)
      expect(fs.readdirSync(dir).sort()).toEqual(['fresh.mp4', 'sub', 'writing.part.mp4'])
      expect(fs.existsSync(path.join(dir, 'sub', 'deep.mp4'))).toBe(true)
      expect(fs.existsSync(path.join(root, 'outside.mp4'))).toBe(true)
      pruneViewCopies(path.join(root, 'missing'))
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
