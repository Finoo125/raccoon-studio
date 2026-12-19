import { describe, it, expect } from 'vitest'
import { projectDir, assetsDir, deleteProject, createProject } from './projects'

describe('createProject', () => {
  it('makes a v2 project with one video track and a clip-sound track', () => {
    const p = createProject('Test v2')
    try {
      expect(p.version).toBe(2)
      expect(p.settings).toEqual({ width: 1280, height: 720, fps: 24, shape: '16:9' })
      expect(p.tracks.map((t) => [t.kind, t.role])).toEqual([['video', undefined], ['audio', 'clip-sound']])
    } finally {
      deleteProject(p.id)
    }
  })
})

describe('a v1 project (part 6)', () => {
  it('is saved as v2 once, its v1 file kept as project.v1.json, and the second open has no notice', async () => {
    const fs = (await import('fs')).default
    const path = (await import('path')).default
    const { loadProject } = await import('./projects')
    const p = createProject('Old one')
    const file = path.join(projectDir(p.id), 'project.json')
    const clip = (id: string, startSec: number) => ({ id, assetId: 'a', startSec, inSec: 0, outSec: 4, volume: 1 })
    // Movie Maker's v1: two video tracks; B overlaps A, so it moves to the end (a notice).
    const v1 = {
      id: p.id, name: 'Old one', createdAt: '2026-01-01T00:00:00Z', modifiedAt: '2026-01-01T00:00:00Z',
      settings: { width: 1280, height: 720, fps: 24 },
      assets: [{ id: 'a', kind: 'video', source: 'gallery', path: '/gone.mp4', filename: 'gone.mp4', durationSec: 10, hasAudio: true }],
      tracks: [{ id: 't0', kind: 'video', clips: [clip('A', 0)] }, { id: 't1', kind: 'video', clips: [clip('B', 1)] }],
    }
    fs.writeFileSync(file, JSON.stringify(v1))
    try {
      expect(loadProject(p.id)!.notices).toHaveLength(1)
      expect(JSON.parse(fs.readFileSync(path.join(projectDir(p.id), 'project.v1.json'), 'utf8'))).toEqual(v1)
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
      expect(saved.version).toBe(2)
      expect(saved.assets[0].offline).toBeUndefined() // a load-time mark, never saved
      expect(loadProject(p.id)!.notices).toEqual([])
    } finally {
      deleteProject(p.id)
    }
  })

  it('its first save after the migration is accepted with the base the load gave (final review #1)', async () => {
    const fs = (await import('fs')).default
    const path = (await import('path')).default
    const { loadProject, saveSentProject } = await import('./projects')
    const p = createProject('Old two')
    const v1 = {
      id: p.id, name: 'Old two', createdAt: '2026-01-01T00:00:00Z', modifiedAt: '2026-01-01T00:00:00Z',
      settings: { width: 1280, height: 720, fps: 24 }, assets: [], tracks: [{ id: 't0', kind: 'video', clips: [] }],
    }
    fs.writeFileSync(path.join(projectDir(p.id), 'project.json'), JSON.stringify(v1))
    try {
      const loaded = loadProject(p.id)!.project
      const res = saveSentProject(p.id, { ...loaded, name: 'Edited' }, loaded.modifiedAt)
      expect(res).not.toHaveProperty('error')
    } finally {
      deleteProject(p.id)
    }
  })
})

describe('project id guard', () => {
  it('rejects path-like ids before they reach a filesystem path', () => {
    expect(() => projectDir('..')).toThrow(/invalid project id/i)
    expect(() => projectDir('../../etc')).toThrow(/invalid project id/i)
    expect(() => assetsDir('a/b')).toThrow(/invalid project id/i)
    expect(() => deleteProject('..')).toThrow(/invalid project id/i)
    expect(() => projectDir('0f8b7c1a-1111-2222-3333-444455556666')).not.toThrow()
  })
})

describe('the projects folder', () => {
  it('is RACCOON_MOVIE_PROJECTS_DIR when set (the wiki sandbox keeps its projects apart)', async () => {
    const { vi } = await import('vitest')
    const old = process.env.RACCOON_MOVIE_PROJECTS_DIR
    process.env.RACCOON_MOVIE_PROJECTS_DIR = 'C:/sandbox/projects'
    vi.resetModules()
    const fresh = await import('./projects')
    expect(fresh.PROJECTS_DIR).toBe((await import('path')).resolve('C:/sandbox/projects'))
    if (old === undefined) delete process.env.RACCOON_MOVIE_PROJECTS_DIR
    else process.env.RACCOON_MOVIE_PROJECTS_DIR = old
    vi.resetModules()
  })
})

describe('quick edits', () => {
  it('are hidden from the list until kept, and swept a day after their last save', async () => {
    const fs = (await import('fs')).default
    const path = (await import('path')).default
    const { createQuickProject, isQuick, keepProject, listProjects, sweepQuickProjects, QUICK_TTL_MS } = await import('./projects')
    const q = createQuickProject('clip')
    const old = createQuickProject('old clip')
    try {
      expect(isQuick(q.id)).toBe(true)
      expect(listProjects().map((p) => p.id)).not.toContain(q.id)
      // A day old: swept; a fresh one stays.
      const stale = (Date.now() - QUICK_TTL_MS - 60_000) / 1000
      fs.utimesSync(path.join(projectDir(old.id), 'project.json'), stale, stale)
      sweepQuickProjects()
      expect(fs.existsSync(projectDir(old.id))).toBe(false)
      expect(fs.existsSync(projectDir(q.id))).toBe(true)
      keepProject(q.id)
      expect(isQuick(q.id)).toBe(false)
      expect(listProjects().map((p) => p.id)).toContain(q.id)
      // Kept: never swept, however old.
      fs.utimesSync(path.join(projectDir(q.id), 'project.json'), stale, stale)
      sweepQuickProjects()
      expect(fs.existsSync(projectDir(q.id))).toBe(true)
    } finally {
      deleteProject(q.id)
      deleteProject(old.id)
    }
  })
})

describe('saving the project file (long-film round, item 4)', () => {
  it('a save goes through a temporary file and keeps the previous copy as project.json.bak', async () => {
    const fs = (await import('fs')).default
    const path = (await import('path')).default
    const { saveProject } = await import('./projects')
    const p = createProject('First')
    try {
      saveProject({ ...p, name: 'Second' })
      const dir = projectDir(p.id)
      expect(JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8')).name).toBe('Second')
      expect(JSON.parse(fs.readFileSync(path.join(dir, 'project.json.bak'), 'utf8')).name).toBe('First')
      expect(fs.existsSync(path.join(dir, 'project.json.tmp'))).toBe(false)
    } finally {
      deleteProject(p.id)
    }
  })

  it('a broken project.json opens from its backup and stays in the list', async () => {
    const fs = (await import('fs')).default
    const path = (await import('path')).default
    const { saveProject, loadProject, listProjects } = await import('./projects')
    const p = createProject('Kept')
    try {
      saveProject({ ...p, name: 'Kept 2' })
      fs.writeFileSync(path.join(projectDir(p.id), 'project.json'), '{"id":')
      expect(loadProject(p.id)!.project.name).toBe('Kept')
      expect(listProjects().map((x) => x.id)).toContain(p.id)
    } finally {
      deleteProject(p.id)
    }
  })

  it('a file from a newer Raccoon is not opened and is left byte-identical (item 6)', async () => {
    const fs = (await import('fs')).default
    const path = (await import('path')).default
    const { loadProject } = await import('./projects')
    const p = createProject('Future')
    const file = path.join(projectDir(p.id), 'project.json')
    const text = JSON.stringify({ ...p, version: 3 })
    fs.writeFileSync(file, text)
    try {
      expect(loadProject(p.id)).toBeNull()
      expect(fs.readFileSync(file, 'utf8')).toBe(text)
      // The editor's page says why (long-film round, item 26), instead of "could not be found".
      const { projectProblem } = await import('./projects')
      expect(projectProblem(p.id)).toMatch(/newer Raccoon Studio/)
      expect(projectProblem('no-such-project')).toBeNull()
    } finally {
      deleteProject(p.id)
    }
  })
})

describe('a save from another tab (long-film round, item 5)', () => {
  it('a save based on an older modifiedAt is refused with 409 and changes nothing', async () => {
    const { saveSentProject, loadProject } = await import('./projects')
    const p = createProject('Tabs')
    try {
      const first = saveSentProject(p.id, { ...p, name: 'Tab A' }, p.modifiedAt)
      if (!('project' in first)) throw new Error('first save refused')
      const stale = saveSentProject(p.id, { ...p, name: 'Tab B' }, p.modifiedAt)
      expect(stale).toEqual({ error: 'This project was changed in another tab or window', status: 409 })
      expect(loadProject(p.id)!.project.name).toBe('Tab A')
    } finally {
      deleteProject(p.id)
    }
  })

  it('a save with the current base, or without a base (an older tab), is accepted', async () => {
    const { saveSentProject } = await import('./projects')
    const p = createProject('Tabs')
    try {
      const a = saveSentProject(p.id, { ...p, name: 'A' }, p.modifiedAt)
      if (!('project' in a)) throw new Error('refused')
      expect('project' in saveSentProject(p.id, { ...p, name: 'B' }, a.project.modifiedAt)).toBe(true)
      expect('project' in saveSentProject(p.id, { ...p, name: 'C' })).toBe(true)
    } finally {
      deleteProject(p.id)
    }
  })

  it('a stored project without modifiedAt accepts any base', async () => {
    const fs = (await import('fs')).default
    const path = (await import('path')).default
    const { saveSentProject } = await import('./projects')
    const p = createProject('Old')
    const rest: Partial<typeof p> = { ...p }
    delete rest.modifiedAt
    fs.writeFileSync(path.join(projectDir(p.id), 'project.json'), JSON.stringify(rest))
    try {
      expect('project' in saveSentProject(p.id, { ...p, name: 'New' }, '2020-01-01T00:00:00.000Z')).toBe(true)
    } finally {
      deleteProject(p.id)
    }
  })
})

describe('media paths on Windows (long-film round, item 13)', () => {
  it.runIf(process.platform === 'win32')('a path that differs only in letter case is still inside the projects folder', async () => {
    const path = (await import('path')).default
    const { isMovieMediaPath, PROJECTS_DIR } = await import('./projects')
    expect(isMovieMediaPath(path.join(PROJECTS_DIR.toUpperCase(), 'p', 'assets', 'a.mp4'))).toBe(true)
    expect(isMovieMediaPath(path.join(PROJECTS_DIR.toLowerCase(), 'p', 'assets', 'a.mp4'))).toBe(true)
    expect(isMovieMediaPath(path.join(PROJECTS_DIR.toUpperCase() + 'X', 'a.mp4'))).toBe(false)
  })
})

describe('a project sent with a request that only reads it (final review #2)', () => {
  it('sentProject gives the posted project without saving it, so the editor’s base stays the file’s', async () => {
    const fs = (await import('fs')).default
    const path = (await import('path')).default
    const { sentProject } = await import('./projects')
    const p = createProject('Read only')
    const file = path.join(projectDir(p.id), 'project.json')
    const before = fs.readFileSync(file, 'utf8')
    try {
      const res = sentProject(p.id, { ...p, name: 'As the editor shows it' })
      expect('project' in res && res.project.name).toBe('As the editor shows it')
      expect(fs.readFileSync(file, 'utf8')).toBe(before)
      expect(sentProject(p.id, { ...p, id: 'other' })).toEqual({ error: 'Project id mismatch', status: 400 })
      expect(sentProject(p.id, 'nonsense')).toEqual({ error: 'Not a movie project', status: 400 })
      expect(sentProject('no-such', p)).toEqual({ error: 'Not found', status: 404 })
    } finally {
      deleteProject(p.id)
    }
  })
})

describe('a document cannot point ffmpeg at other files (security review)', () => {
  it('an asset outside the media folders is offline, sent or saved, and its path is kept', async () => {
    const fs = (await import('fs')).default
    const path = (await import('path')).default
    const { loadProject, saveSentProject, sentProject } = await import('./projects')
    const p = createProject('Outside')
    const outside = path.join(path.dirname(projectDir(p.id)), '..', 'elsewhere.mp4')
    const inside = path.join(projectDir(p.id), 'assets', 'in.mp4')
    fs.writeFileSync(outside, 'x')
    fs.writeFileSync(inside, 'x')
    const asset = (id: string, file: string) => ({ id, kind: 'video' as const, source: 'imported' as const, path: file, filename: 'x.mp4', durationSec: 1, hasAudio: false })
    const sent = { ...p, assets: [asset('o', outside), asset('i', inside)] }
    try {
      const read = sentProject(p.id, sent)
      expect('project' in read && read.project.assets.map((a) => a.offline)).toEqual([true, false])
      expect('project' in saveSentProject(p.id, sent)).toBe(true)
      expect(loadProject(p.id)!.project.assets.map((a) => [a.path, a.offline])).toEqual([[outside, true], [inside, false]])
    } finally {
      fs.rmSync(outside, { force: true })
      deleteProject(p.id)
    }
  })

  it('a v1 project whose project.json is gone opens from its .bak (the v1 copy is what was read)', async () => {
    const fs = (await import('fs')).default
    const path = (await import('path')).default
    const { loadProject } = await import('./projects')
    const p = createProject('Only bak')
    const file = path.join(projectDir(p.id), 'project.json')
    const v1 = { id: p.id, name: 'Only bak', createdAt: '', modifiedAt: '', settings: { width: 1280, height: 720, fps: 24 }, assets: [], tracks: [{ id: 't', kind: 'video', clips: [] }] }
    fs.writeFileSync(`${file}.bak`, JSON.stringify(v1))
    fs.rmSync(file)
    try {
      expect(loadProject(p.id)?.project.version).toBe(2)
      expect(JSON.parse(fs.readFileSync(path.join(projectDir(p.id), 'project.v1.json'), 'utf8'))).toEqual(v1)
    } finally {
      deleteProject(p.id)
    }
  })
})
