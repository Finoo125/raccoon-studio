import { describe, expect, test, vi } from 'vitest'
import type { PlanGrade } from '@/lib/video-edit/plan'
import { defaultGrade } from '@/lib/video-edit/grade'
import { NO_SPATIAL } from '@/lib/video-edit/spatial'
import { GradeTables, type BakeJob } from './grade-tables'

const big = (key: string): PlanGrade => ({ tableKey: key, tableSize: 256, grade: defaultGrade(), box: { w: 10, h: 10 }, ...NO_SPATIAL })
const small = (key: string): PlanGrade => ({ tableKey: key, tableSize: 33, grade: defaultGrade(), box: { w: 10, h: 10 }, ...NO_SPATIAL })

/** A bake whose jobs finish only when the test says so. */
function controlled() {
  const waiting: { job: BakeJob; done: () => void }[] = []
  const bake = (job: BakeJob) => new Promise<Uint8Array>((resolve) => waiting.push({ job, done: () => resolve(new Uint8Array(job.size ** 3 * 3)) }))
  const finish = async (size: number) => {
    for (const w of waiting.filter((x) => x.job.size === size)) w.done()
    await new Promise((r) => setTimeout(r, 0))
  }
  return { bake, finish, waiting }
}

describe('GradeTables', () => {
  test('serves the 33 stand-in while the exact table bakes', async () => {
    const c = controlled()
    const onReady = vi.fn()
    const t = new GradeTables(c.bake, onReady)
    expect(t.table(big('m'))).toBeNull()
    await c.finish(33)
    expect(t.table(big('m'))).toMatchObject({ size: 33, exact: false })
    await c.finish(256)
    expect(t.table(big('m'))).toMatchObject({ size: 256, exact: true })
    expect(onReady).toHaveBeenCalledTimes(2)
  })

  test('prefetching five different 256³ grades bakes no 256³ table until one is drawn', async () => {
    const c = controlled()
    const t = new GradeTables(c.bake, () => {})
    for (const k of ['a', 'b', 'c', 'd', 'e']) t.prefetchStandIn(big(k))
    expect(c.waiting.filter((w) => w.job.size === 256)).toHaveLength(0)
    expect(c.waiting.filter((w) => w.job.size === 33)).toHaveLength(5)
    t.table(big('a'))
    expect(c.waiting.filter((w) => w.job.size === 256)).toHaveLength(1)
  })

  test('drawing two of them keeps both (no re-bake while they stay on screen)', async () => {
    let bakes256 = 0
    const bake = (job: BakeJob) => { if (job.size === 256) bakes256++; return Promise.resolve(new Uint8Array(job.size ** 3 * 3)) }
    const t = new GradeTables(bake, () => {})
    const keys = ['a', 'b', 'c', 'd', 'e']
    for (let round = 0; round < 4; round++) {
      // Every edit makes a new plan: the whole plan is prefetched, the two clips on screen are drawn.
      for (const k of keys) t.prefetchStandIn(big(k))
      t.table(big('a'))
      t.table(big('b'))
      await new Promise((r) => setTimeout(r, 0))
    }
    expect(t.table(big('a'))?.exact).toBe(true)
    expect(t.table(big('b'))?.exact).toBe(true)
    expect(bakes256).toBe(2)
  })

  test('keeps at most three 256³ tables', async () => {
    const bake = (job: BakeJob) => Promise.resolve(new Uint8Array(job.size ** 3 * 3))
    const t = new GradeTables(bake, () => {})
    for (const k of ['a', 'b', 'c', 'd']) {
      t.prefetch(big(k))
      await t.whenAvailable(big(k))
      await new Promise((r) => setTimeout(r, 0))
    }
    expect(['a', 'b', 'c', 'd'].map((k) => t.table(big(k))?.exact)).toEqual([false, true, true, true])
  })

  test('keeps at most 64 33³ tables, the least recently used going first (a slider drag makes one per tick)', async () => {
    let baked = 0
    const bake = (job: BakeJob) => { baked++; return Promise.resolve(new Uint8Array(job.size ** 3 * 3)) }
    const t = new GradeTables(bake, () => {})
    for (let i = 0; i < 100; i++) {
      await t.whenAvailable(small(`k${i}`))
      t.table(small('k0')) // in use all along: stays
    }
    await new Promise((r) => setTimeout(r, 0))
    expect(t.table(small('k0'))?.exact).toBe(true)
    expect(t.table(small('k99'))?.exact).toBe(true)
    const before = baked
    expect(t.table(small('k1'))).toBeNull() // dropped, so asked again
    expect(baked).toBe(before + 1)
  })

  test('a 33³ grade is exact once baked, and is baked once', async () => {
    const c = controlled()
    const t = new GradeTables(c.bake, () => {})
    t.table(small('s'))
    t.prefetch(small('s'))
    expect(c.waiting).toHaveLength(1)
    await c.finish(33)
    expect(t.table(small('s'))).toMatchObject({ size: 33, exact: true })
  })

  test("a grade with an imported LUT bakes with that LUT, loaded once", async () => {
    const jobs: BakeJob[] = []
    const lut = { size: 2, data: new Float32Array(24), min: [0, 0, 0] as [number, number, number], max: [1, 1, 1] as [number, number, number] }
    const loadLut = vi.fn(async () => lut)
    const t = new GradeTables((job) => { jobs.push(job); return Promise.resolve(new Uint8Array(job.size ** 3 * 3)) }, () => {}, loadLut)
    const g: PlanGrade = { ...big('l'), grade: { ...defaultGrade(), lut: { file: 'k.cube', name: 'k', strength: 0.4 } } }
    await t.whenAvailable(g)
    await new Promise((r) => setTimeout(r, 0))
    expect(jobs.map((j) => j.lut)).toEqual([lut, lut])
    expect(loadLut).toHaveBeenCalledTimes(1)
  })

  test('a LUT that did not load is asked for again later, not on every draw, and its picture is marked until then (B-15)', async () => {
    vi.useFakeTimers()
    try {
      const jobs: BakeJob[] = []
      const lut = { size: 2, data: new Float32Array(24), min: [0, 0, 0] as [number, number, number], max: [1, 1, 1] as [number, number, number] }
      let up = false
      const loadLut = vi.fn(async () => { if (!up) throw new Error('Failed to fetch'); return lut })
      const t = new GradeTables((job) => { jobs.push(job); return Promise.resolve(new Uint8Array(job.size ** 3 * 3)) }, () => {}, loadLut)
      const g: PlanGrade = { ...small('l'), grade: { ...defaultGrade(), lut: { file: 'k.cube', name: 'k', strength: 0.4 } } }
      await t.whenAvailable(g)
      const without = t.table(g)
      expect(without).toMatchObject({ exact: false })
      for (let i = 0; i < 50; i++) { t.table(g); await vi.advanceTimersByTimeAsync(40) } // 2 s of playback
      expect(loadLut).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(10_000)
      t.table(g) // still down: asked once more, the table it has stays (nothing new to bake)
      await vi.advanceTimersByTimeAsync(0)
      expect(loadLut).toHaveBeenCalledTimes(2)
      expect(jobs).toHaveLength(1)
      up = true
      await vi.advanceTimersByTimeAsync(10_000)
      expect(t.table(g)).toMatchObject({ exact: false }) // the stand-in keeps showing while the LUT loads
      await vi.advanceTimersByTimeAsync(0)
      expect(jobs.map((j) => j.lut)).toEqual([null, lut])
      const withLut = t.table(g)
      expect(withLut).toMatchObject({ exact: true })
      expect(withLut!.key).not.toBe(without!.key) // the compositor uploads a table once per key
    } finally {
      vi.useRealTimers()
    }
  })

  test('whenAvailable resolves once the stand-in is there', async () => {
    const c = controlled()
    const t = new GradeTables(c.bake, () => {})
    let ready = false
    void t.whenAvailable(big('w')).then(() => { ready = true })
    await new Promise((r) => setTimeout(r, 0))
    expect(ready).toBe(false)
    await c.finish(33)
    expect(ready).toBe(true)
  })

  test('a film of more than 64 graded clips keeps the table of every clip, so none is baked again (minors round, review #24)', async () => {
    const c = controlled()
    const t = new GradeTables(c.bake, () => {})
    const grades = Array.from({ length: 100 }, (_, i) => small(`k${i}`))
    t.prefetchPlan(grades)
    await c.finish(33)
    t.prefetchPlan(grades)
    expect(grades.every((g) => t.table(g))).toBe(true)
    expect(c.waiting).toHaveLength(100)
  })

  test('a slider drag on one clip of a long film bakes only the dragged grade (minors round, review #24)', async () => {
    const c = controlled()
    const t = new GradeTables(c.bake, () => {})
    const rest = Array.from({ length: 70 }, (_, i) => small(`k${i}`))
    for (let tick = 0; tick < 40; tick++) {
      t.prefetchPlan([...rest, small(`drag${tick}`)])
      await c.finish(33)
    }
    expect(c.waiting).toHaveLength(70 + 40)
  })
})
