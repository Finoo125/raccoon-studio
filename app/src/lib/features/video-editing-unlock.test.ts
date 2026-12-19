import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// Media Editing's one release switch (spec §1): every Video Editing page and /api/movies route unlocks through
// VIDEO_EDITING_UNLOCK, so flipping it moves them all; a literal 'movie-maker' would stay behind.
const APP = path.join(__dirname, '..', '..', 'app')
const routes = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? routes(path.join(dir, e.name)) : e.name === 'route.ts' ? [path.join(dir, e.name)] : [])

describe('Video Editing unlock', () => {
  const files = [
    ...routes(path.join(APP, 'api', 'movies')),
    path.join(APP, '(studio)', 'video-editing', 'page.tsx'),
    path.join(APP, '(studio)', 'video-editing', '[id]', 'page.tsx'),
  ]
  it.each(files.map((f) => [path.relative(APP, f), f]))('%s unlocks through VIDEO_EDITING_UNLOCK', (_, f) => {
    const src = fs.readFileSync(f, 'utf8')
    expect(src).toContain('VIDEO_EDITING_UNLOCK')
    expect(src).not.toMatch(/['"]movie-maker['"]/)
  })
})
