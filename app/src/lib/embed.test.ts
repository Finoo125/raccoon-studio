import { describe, it, expect } from 'vitest'
import { EMBED_SCRIPT, embedded, embedKey, embedMessage, filmExtra, frameAncestors, prefillId } from './embed'

const store = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}

describe('Film Studio embed mode (Raccoon screens design §4.1)', () => {
  it('turns on from ?embed=film and stays on for the frame (sessionStorage)', () => {
    const s = store()
    expect(embedded('?embed=film', s, true)).toBe(true)
    expect(embedded('', s, true)).toBe(true)
    expect(embedded('', store(), true)).toBe(false)
    expect(embedded('?embed=other', store(), true)).toBe(false)
  })

  it('turns on from ?embed=film when the frame may not use storage (Film Studio on another site, e.g. 127.0.0.1)', () => {
    const blocked = { getItem: () => { throw new Error('SecurityError') }, setItem: () => { throw new Error('SecurityError') } }
    expect(embedded('?embed=film', blocked, true)).toBe(true)
    expect(embedded('?embed=film', null, true)).toBe(true)
    expect(embedded('', blocked, true)).toBe(false)
    expect(embedded('', null, true)).toBe(false)
  })

  it('never turns on outside a frame, even with the flag in the session (a top-level Raccoon page keeps its top bar)', () => {
    const s = store()
    expect(embedded('?embed=film', s, false)).toBe(false)
    expect(embedded('?embed=film', s, true)).toBe(true)
    expect(embedded('', s, false)).toBe(false)
  })

  it('embedKey prefixes only in embed mode, so a normal Raccoon tab keeps its own form and History', () => {
    expect(embedKey('raccoon-studio:edit-history', true)).toBe('film:raccoon-studio:edit-history')
    expect(embedKey('raccoon-studio:edit-history', false)).toBe('raccoon-studio:edit-history')
  })

  it("lets only Film Studio's address frame Raccoon", () => {
    expect(frameAncestors()).toBe("frame-ancestors 'self' http://localhost:3100 http://127.0.0.1:3100")
    expect(frameAncestors('http://a:1 javascript:x https://b.example')).toBe(
      "frame-ancestors 'self' http://localhost:3100 http://127.0.0.1:3100 http://a:1 https://b.example")
  })

  it('reads the env like RACCOON_ALLOWED_HOSTS: commas or spaces, a trailing slash forgiven', () => {
    expect(frameAncestors('http://a:1/,https://b.example')).toBe(
      "frame-ancestors 'self' http://localhost:3100 http://127.0.0.1:3100 http://a:1 https://b.example")
  })

  it("takes only Film Studio's two messages: open one of the three screens, or the queue", () => {
    expect(embedMessage({ film: 'go', href: '/edit-image?embed=film&add=%2Fx' })).toEqual({ go: '/edit-image?embed=film&add=%2Fx' })
    expect(embedMessage({ film: 'go', href: '/gallery' })).toEqual({ go: '/gallery' })
    expect(embedMessage({ film: 'queue' })).toEqual({ queue: true })
    for (const href of ['//evil.example/generate', 'https://evil.example/generate', '/settings', '/generate#x', 'javascript:alert(1)', '/generatex']) {
      expect(embedMessage({ film: 'go', href })).toBeNull()
    }
    expect(embedMessage('go')).toBeNull()
    expect(embedMessage(null)).toBeNull()
  })

  it('opens Generate Video too (story map, round 3b)', () => {
    const href = `/generate-videos?embed=film&prefill=${'ab'.repeat(16)}`
    expect(embedMessage({ film: 'go', href })).toEqual({ go: href })
    expect(embedMessage({ film: 'go', href: '/generate-videosx' })).toBeNull()
  })

  it("reads a prefill id from Generate Video's address", () => {
    expect(prefillId(`?embed=film&prefill=${'0f'.repeat(16)}`)).toBe('0f'.repeat(16))
    expect(prefillId('?embed=film')).toBeNull()
    expect(prefillId('?prefill=../x')).toBeNull()
    expect(prefillId(`?prefill=${'AB'.repeat(16)}`)).toBeNull()
  })
})

describe("filmExtra (a render from Film Studio's prefilled frame is tagged, design 2026-12-03 §5.2)", () => {
  const id = 'a'.repeat(32)
  it('tags nothing without a prefill', () => {
    expect(filmExtra(null, 90)).toEqual({})
  })
  it("tags the prefill, with Raccoon's estimate in whole seconds when it has one", () => {
    expect(filmExtra(id, null)).toEqual({ film: { prefill: id } })
    expect(filmExtra(id, 151.6)).toEqual({ film: { prefill: id, estimateS: 152 } })
  })
})

/** Runs the pre-paint script as the page would, against a fake window: what does it mark on <html>? */
function runScript(o: { search: string; framed: boolean; storage: ReturnType<typeof store> | 'blocked' }) {
  const attrs: Record<string, string> = {}
  const win = {
    location: { search: o.search },
    get sessionStorage() { if (o.storage === 'blocked') throw new Error('SecurityError'); return o.storage },
  } as Record<string, unknown>
  win.self = win
  win.top = o.framed ? {} : win
  const doc = { documentElement: { setAttribute: (k: string, v: string) => { attrs[k] = v } } }
  new Function('window', 'document', 'location', 'sessionStorage', 'URLSearchParams', EMBED_SCRIPT)(
    win, doc, win.location, undefined, URLSearchParams)
  return attrs['data-embed']
}

describe('embed mode before the first paint (app rework §5.9)', () => {
  it('marks <html> in Film Studio’s frame from ?embed=film, so the top bar never paints', () => {
    const s = store()
    expect(runScript({ search: '?embed=film', framed: true, storage: s })).toBe('film')
    expect(s.getItem('raccoon-studio:embed')).toBe('film')
  })
  it('keeps the mark after a reload inside the frame (the flag in the session)', () => {
    const s = store(); s.setItem('raccoon-studio:embed', 'film')
    expect(runScript({ search: '', framed: true, storage: s })).toBe('film')
  })
  it('never marks a top-level Raccoon tab', () => {
    const s = store(); s.setItem('raccoon-studio:embed', 'film')
    expect(runScript({ search: '?embed=film', framed: false, storage: s })).toBeUndefined()
    expect(runScript({ search: '', framed: true, storage: store() })).toBeUndefined()
  })
  it('marks from the address when the frame may not use storage', () => {
    expect(runScript({ search: '?embed=film', framed: true, storage: 'blocked' })).toBe('film')
  })
})
