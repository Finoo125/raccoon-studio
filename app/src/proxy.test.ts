import { describe, it, expect } from 'vitest'
import { config } from './proxy'

/** The matcher as a plain regex: which /api paths the request guard runs on via the proxy. */
const guarded = (p: string) => new RegExp(`^${config.matcher}$`).test(p)

describe('proxy matcher', () => {
  it('skips the film upload route (Next would cut its body at 10 MB); the route guards itself', () => {
    expect(guarded('/api/film/v1/uploads')).toBe(false)
  })
  it('still guards every other film route', () => {
    for (const p of ['/api/film/v1/info', '/api/film/v1/renders', '/api/film/v1/finish', '/api/film/v1/jobs/x']) {
      expect(guarded(p)).toBe(true)
    }
  })
})
