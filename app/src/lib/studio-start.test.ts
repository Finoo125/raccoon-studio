import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildIsCurrent, buildKey } from '../../studio.mjs'

let app: string
const git = (...a: string[]) => execFileSync('git', ['-C', app, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'ignore' })
const commit = () => git('commit', '-q', '--allow-empty', '-m', 'x')
const fakeBuild = () => {
  mkdirSync(join(app, '.next'), { recursive: true })
  writeFileSync(join(app, '.next', 'BUILD_ID'), 'abc')
  writeFileSync(join(app, '.next', 'studio-build'), buildKey(app)!)
}

beforeEach(() => {
  vi.stubEnv('RACCOON_FILM_STUDIO_ORIGIN', undefined)
  app = mkdtempSync(join(tmpdir(), 'studio-start-'))
  git('init', '-q')
  commit()
})
afterEach(() => { vi.unstubAllEnvs(); rmSync(app, { recursive: true, force: true }) })

describe('which version the studio starts', () => {
  it('uses the build of this commit', () => {
    expect(buildIsCurrent(app)).toBe(false)
    fakeBuild()
    expect(buildIsCurrent(app)).toBe(true)
  })
  it('does not serve an old build after new code arrived', () => {
    fakeBuild()
    commit()
    expect(buildIsCurrent(app)).toBe(false)
  })
  it('does not use a build that never finished', () => {
    fakeBuild()
    rmSync(join(app, '.next', 'BUILD_ID'))
    expect(buildIsCurrent(app)).toBe(false)
  })
  it('does not use a build nobody stamped (a plain `npm run build`)', () => {
    fakeBuild()
    rmSync(join(app, '.next', 'studio-build'))
    expect(buildIsCurrent(app)).toBe(false)
  })
  it('needs a new build when the Film Studio address changes, not for other settings', () => {
    fakeBuild()
    writeFileSync(join(app, '.env.local'), 'OLLAMA_BASE_URL=http://x\n')
    expect(buildIsCurrent(app)).toBe(true)
    writeFileSync(join(app, '.env.local'), 'RACCOON_FILM_STUDIO_ORIGIN=http://localhost:4000\r\n')
    expect(buildIsCurrent(app)).toBe(false)
  })
  it('every npm start command listens on this computer only', () => {
    const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'))
    for (const s of ['dev', 'start']) expect(scripts[s]).toContain('-H 127.0.0.1')
    expect(readFileSync('studio.mjs', 'utf8')).toContain("['-H', '127.0.0.1', ...args]")
  })
})
