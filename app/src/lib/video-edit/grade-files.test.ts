import { afterAll, describe, expect, test } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { defaultGrade } from './grade'
import type { PlanGrade } from './plan'
import { gradeCacheDir, gradeTableFile, pruneOldGradeCaches } from './grade-files'
import { bakeFingerprint, gradeTableKey } from './grade'
import { NO_SPATIAL } from './spatial'

const HAS_FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0
const made: string[] = []
afterAll(() => made.forEach((p) => fs.rmSync(p, { force: true })))

/** A grade no other test uses, so the cache starts empty for it. */
function unique(mixer: boolean): PlanGrade {
  const grade = { ...defaultGrade(), look: { id: 'sunset', intensity: Math.random() } }
  if (mixer) grade.hsl.red.sat = 10
  return { tableKey: gradeTableKey(grade), tableSize: mixer ? 256 : 33, grade, box: { w: 1280, h: 720 }, ...NO_SPATIAL }
}

describe.skipIf(!HAS_FFMPEG)('gradeTableFile', () => {
  test("the cache folder is named by the bake's own output, so an update to the colour code never reuses old tables", async () => {
    const g = unique(false)
    const t = await gradeTableFile(g, os.tmpdir())
    made.push(t.path)
    expect(bakeFingerprint()).toMatch(/^[0-9a-f]{16}$/)
    expect(path.dirname(t.path)).toBe(gradeCacheDir())
    expect(path.basename(gradeCacheDir())).toBe(bakeFingerprint())
  })

  test('folders of other fingerprints (and loose files from before) are removed', () => {
    const root = path.dirname(gradeCacheDir())
    const stale = path.join(root, '0123456789abcdef')
    const loose = path.join(root, 'deadbeefdeadbeef.cube')
    fs.mkdirSync(stale, { recursive: true })
    fs.writeFileSync(loose, 'x')
    pruneOldGradeCaches()
    expect(fs.existsSync(stale)).toBe(false)
    expect(fs.existsSync(loose)).toBe(false)
    expect(fs.existsSync(gradeCacheDir())).toBe(true)
  })

  // As a share of the whole bake, so a busy machine (the full suite runs files in parallel: 11.5 s instead of 4.5 s)
  // cannot fail it: sliced, the longest stall is ~3 % of the bake (139 ms alone, 361 ms under load); in one piece it
  // was the bake itself (2.2 s alone).
  test('a 256³ bake lets the server answer other requests meanwhile (no stall over a quarter of the bake)', { timeout: 60_000 }, async () => {
    const g = unique(true)
    const t0 = performance.now()
    let last = t0
    let worst = 0
    const tick = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now }, 5)
    const t = await gradeTableFile(g, os.tmpdir())
    clearInterval(tick)
    const total = performance.now() - t0
    made.push(t.path)
    console.log(`[grade-files] longest stall during a 256³ bake: ${worst.toFixed(0)} ms of ${total.toFixed(0)} ms`)
    expect(worst).toBeLessThan(total / 4)
  })

  test('a 33 grade writes one cube and reuses it', async () => {
    const g = unique(false)
    const first = await gradeTableFile(g, os.tmpdir())
    made.push(first.path)
    expect(first.kind).toBe('cube')
    expect(fs.readFileSync(first.path, 'utf8')).toContain('LUT_3D_SIZE 33')
    const mtime = fs.statSync(first.path).mtimeMs
    const again = await gradeTableFile(g, os.tmpdir())
    expect(again.path).toBe(first.path)
    expect(fs.statSync(again.path).mtimeMs).toBe(mtime)
  })

  test('a grade whose LUT file is gone is refused, naming it', async () => {
    const grade = { ...defaultGrade(), lut: { file: 'gone.cube', name: 'Kodak 2383', strength: 0.4 } }
    const g: PlanGrade = { tableKey: gradeTableKey(grade), tableSize: 256, grade, box: { w: 10, h: 10 }, ...NO_SPATIAL }
    await expect(gradeTableFile(g, fs.mkdtempSync(path.join(os.tmpdir(), 'lut-proj-')))).rejects.toThrow('The LUT "Kodak 2383" is missing from this project')
  })

  test('a 256 grade writes a 4096×4096 PNG', { timeout: 60_000 }, async () => {
    const t = await gradeTableFile(unique(true), os.tmpdir())
    made.push(t.path)
    expect(t.kind).toBe('hald')
    const p = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', t.path])
    expect(String(p.stdout).trim()).toBe('4096,4096')
  })
})
