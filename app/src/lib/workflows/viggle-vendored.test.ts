import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Viggle Remake's nodes are vendored into RaccoonVideoNodes under OUR names (spec 2026-11-30 part 3): the owner (or a
 * user) may have Viggle's own pack installed, and two packs registering one node name clash.
 */
const PACK = path.resolve(__dirname, '../../../../comfyui/vendor-custom-nodes/RaccoonVideoNodes')
const read = (f: string) => fs.readFileSync(path.join(PACK, f), 'utf8')

describe('the vendored Viggle Remake nodes', () => {
  it('register only Raccoon names, never Viggle\'s', () => {
    const mappings = /NODE_CLASS_MAPPINGS\s*=\s*\{([^}]*)\}/.exec(read('viggle_remake.py'))?.[1] ?? ''
    const keys = [...mappings.matchAll(/"([A-Za-z]+)"\s*:/g)].map((m) => m[1]).sort()
    expect(keys).toEqual(['RaccoonRemakeConditioning', 'RaccoonRemakeKeyframeUntil', 'RaccoonRemakeNoise'])
  })
  it('keep Viggle\'s Apache-2.0 licence beside them, and are loaded by the pack', () => {
    expect(read('LICENSE-Viggle-Remake').trimStart().startsWith('Apache License')).toBe(true)
    expect(read('__init__.py')).toMatch(/from \.viggle_remake import NODE_CLASS_MAPPINGS/)
  })
})
