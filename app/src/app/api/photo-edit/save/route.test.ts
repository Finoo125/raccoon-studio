import { afterAll, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { NextRequest } from 'next/server'

vi.mock('@/lib/addons/guard', () => ({ assertEntitled: async () => null }))
vi.mock('@/lib/system/request-guard', () => ({ guard: () => null }))
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'photo-save-'))
process.env.COMFYUI_OUTPUT_DIR = OUT
const { POST, resolveWithinRoot, nextCopyName } = await import('./route')
afterAll(() => fs.rmSync(OUT, { recursive: true, force: true }))

describe('save helpers', () => {
  it('rejects path traversal', () => {
    expect(resolveWithinRoot('/out', '../etc', 'x.png')).toBeNull()
  })
  it('resolves a safe path', () => {
    expect(resolveWithinRoot('/out', 'sub', 'a.png')).toBe(path.resolve('/out', 'sub', 'a.png'))
  })
  it('increments copy name on collision', () => {
    const exists = (p: string) => p.endsWith('a_edited.png')
    expect(nextCopyName('/out', '', 'a.png', 'png', exists)).toBe('a_edited-2.png')
  })
})

describe('Save as new copy', () => {
  const save = async (fields: Record<string, string>) => {
    const fd = new FormData()
    fd.append('file', new File(['x'], 'a.png', { type: 'image/png' }))
    for (const [k, v] of Object.entries(fields)) fd.append(k, v)
    return (await POST(new NextRequest('http://localhost/api/photo-edit/save', { method: 'POST', body: fd }))).json()
  }

  it("an uploaded picture's copy goes where the Gallery looks: images/EDIT/<date>/ (B-46)", async () => {
    const upload = { mode: 'copy', origin: 'upload', subfolder: '', filename: 'phone.png' }
    const r = await save(upload)
    expect(r.subfolder).toMatch(/^images\/EDIT\/\d{4}-\d{2}-\d{2}$/)
    expect(fs.existsSync(path.join(OUT, r.subfolder, 'phone_edited.png'))).toBe(true)
    expect((await save(upload)).filename).toBe('phone_edited-2.png')
  })

  it("a Gallery picture's copy stays beside it", async () => {
    const r = await save({ mode: 'copy', origin: 'gallery', subfolder: 'images/ZIT/2026-01-02', filename: 'z.png' })
    expect(r).toEqual({ filename: 'z_edited.png', subfolder: 'images/ZIT/2026-01-02' })
  })
})
