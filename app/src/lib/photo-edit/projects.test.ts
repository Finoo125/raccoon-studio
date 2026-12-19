import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { defaultEditState } from './types'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photo-projects-'))
vi.stubEnv('RACCOON_PHOTO_PROJECTS_DIR', dir)
const lib = await import('./projects')
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('photo projects', () => {
  it('keep a copy of the picture and the edit, listed newest first', () => {
    const p = lib.createPhotoProject('', { kind: 'upload', filename: 'beach.jpg' }, Buffer.from('jpeg bytes'), '.JPG')
    expect(p.name).toBe('beach')
    expect(fs.readFileSync(lib.photoProjectFile(p.id, 'picture')!, 'utf8')).toBe('jpeg bytes')
    expect(lib.photoProjectFile(p.id, 'thumb')).toBeNull()

    const edit = { ...defaultEditState(), rotate: 90 as const }
    lib.savePhotoProject(p.id, { editState: edit, thumb: Buffer.from('thumb') })
    expect(lib.loadPhotoProject(p.id)!.editState).toEqual(edit)
    expect(lib.listPhotoProjects()).toEqual([expect.objectContaining({ id: p.id, name: 'beach', hasThumb: true })])

    lib.deletePhotoProject(p.id)
    expect(lib.listPhotoProjects()).toEqual([])
  })

  it('survive a cut-short write: project.json is never written in place, and a broken or missing one falls back to .bak', () => {
    const p = lib.createPhotoProject('safe', { kind: 'upload', filename: 'a.png' }, Buffer.from('png'), 'png')
    const file = path.join(lib.photoProjectDir(p.id), 'project.json')
    const edit = { ...defaultEditState(), rotate: 180 as const }
    lib.savePhotoProject(p.id, { editState: edit })
    expect(fs.existsSync(`${file}.tmp`)).toBe(false)
    expect(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8')).editState).toBeNull()

    lib.savePhotoProject(p.id, { editState: { ...edit, rotate: 270 } })
    fs.writeFileSync(file, '{"id": "trunc') // a write cut short
    expect(lib.loadPhotoProject(p.id)!.editState).toEqual(edit)
    expect(lib.listPhotoProjects().map((x) => x.id)).toContain(p.id)
    fs.rmSync(file)
    expect(lib.loadPhotoProject(p.id)!.name).toBe('safe')
    lib.deletePhotoProject(p.id)
  })

  it('refuse other files and path-like ids', () => {
    expect(() => lib.createPhotoProject('x', { kind: 'upload', filename: 'x.svg' }, Buffer.from(''), 'svg')).toThrow()
    expect(() => lib.photoProjectDir('../etc')).toThrow()
    expect(lib.savePhotoProject('missing', {})).toBeNull()
  })
})
