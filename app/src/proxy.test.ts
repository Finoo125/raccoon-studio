import { describe, it, expect } from 'vitest'
import { config } from './proxy'

/** The matcher as a plain regex: which /api paths the request guard runs on via the proxy. */
const guarded = (p: string) => new RegExp(`^${config.matcher}$`).test(p)

describe('proxy matcher', () => {
  it('skips the film upload route (Next would cut its body at 10 MB); the route guards itself', () => {
    expect(guarded('/api/film/v1/uploads')).toBe(false)
  })
  it('skips the LUT upload (a .cube can pass 10 MB); the route guards itself, and other movie routes stay guarded', () => {
    expect(guarded('/api/movies/abc/lut')).toBe(false)
    for (const p of ['/api/movies/abc', '/api/movies/abc/export', '/api/movies/abc/match']) expect(guarded(p)).toBe(true)
  })
  it('skips the voices routes (an uploaded clip can pass 10 MB), and each of them guards itself', async () => {
    const fs = await import('fs')
    const path = await import('path')
    for (const p of ['/api/voices', '/api/voices/abc', '/api/voices/abc/portrait']) expect(guarded(p)).toBe(false)
    const dir = path.join(__dirname, 'app', 'api', 'voices')
    const routes = fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('route.ts'))
    expect(routes.length).toBe(3)
    for (const f of routes) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8')
      const handlers = src.match(/export async function \w+/g) ?? []
      expect((src.match(/const refused = guard\(req\)/g) ?? []).length, f).toBe(handlers.length)
    }
  })
  it('skips the photo projects routes (a picture can pass 10 MB), and each of them guards itself', async () => {
    const fs = await import('fs')
    const path = await import('path')
    for (const p of ['/api/photo-edit/projects', '/api/photo-edit/projects/abc', '/api/photo-edit/projects/abc/file']) expect(guarded(p)).toBe(false)
    const dir = path.join(__dirname, 'app', 'api', 'photo-edit', 'projects')
    const routes = fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('route.ts'))
    expect(routes.length).toBe(3)
    for (const f of routes) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8')
      const handlers = src.match(/export async function \w+/g) ?? []
      expect((src.match(/const refused = guard\(req\)/g) ?? []).length, f).toBe(handlers.length)
    }
  })
  it('still guards every other film route', () => {
    for (const p of ['/api/film/v1/info', '/api/film/v1/renders', '/api/film/v1/finish', '/api/film/v1/jobs/x']) {
      expect(guarded(p)).toBe(true)
    }
  })
})
