import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { EditorModel } from './editor-state'
import { Saver, type PutResult, type SaverState } from './saver'

const model = (name: string, big = false) => ({ projectId: 'p', name, note: big ? 'x'.repeat(70_000) : '' }) as unknown as EditorModel

/** A scripted server: each send takes the next answer (default ok) and may be held open by a test. */
function setup(answers: (PutResult | 'hang')[] = []) {
  const sent: { body: string; keepalive: boolean }[] = []
  const held: ((r: PutResult) => void)[] = []
  let base: string | null = 'v0'
  let n = 0
  const states: SaverState[] = []
  const saved: string[] = []
  const saver = new Saver({
    body: (m, b) => JSON.stringify({ project: m, base: b }),
    send: (body, keepalive) => {
      sent.push({ body, keepalive })
      const a = answers.shift() ?? { ok: true, modifiedAt: `v${++n}` }
      if (a === 'hang') return new Promise<PutResult>((r) => held.push(r))
      return Promise.resolve(a)
    },
    base: () => base,
    onSaved: (m, at) => { base = at; saved.push((m as unknown as { name: string }).name) },
    onState: (s) => states.push(s),
  })
  const names = () => sent.map((s) => JSON.parse(s.body).project.name)
  const bases = () => sent.map((s) => JSON.parse(s.body).base)
  return { saver, sent, held, states, saved, names, bases, last: () => states[states.length - 1] }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('Saver (long-film round, items 1, 2, 5, 7)', () => {
  test('a change is saved after the 2 s pause, not before', async () => {
    const t = setup()
    t.saver.change(model('A'))
    await vi.advanceTimersByTimeAsync(1900)
    expect(t.sent).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(200)
    expect(t.names()).toEqual(['A'])
    expect(t.saver.pending).toBe(false)
  })

  test('a failed save is kept and retried until it lands', async () => {
    const t = setup([{ ok: false, status: 500 }, { ok: false, status: 0 }])
    t.saver.change(model('A'))
    await vi.advanceTimersByTimeAsync(2000)
    expect(t.last().failed).toBe(true)
    expect(t.saver.pending).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(t.names()).toEqual(['A', 'A', 'A'])
    expect(t.saved).toEqual(['A'])
    expect(t.last()).toEqual({ saving: false, failed: false, conflict: false })
    expect(t.saver.pending).toBe(false)
  })

  test('only one save is in flight; edits during it are saved next, newest only', async () => {
    const t = setup(['hang'])
    t.saver.change(model('A'))
    await vi.advanceTimersByTimeAsync(2000)
    t.saver.change(model('B'))
    t.saver.change(model('C'))
    await vi.advanceTimersByTimeAsync(5000)
    expect(t.names()).toEqual(['A'])
    t.held[0]({ ok: true, modifiedAt: 'v1' })
    await vi.advanceTimersByTimeAsync(5000)
    expect(t.names()).toEqual(['A', 'C'])
  })

  test('each save sends the modifiedAt the previous one returned as its base', async () => {
    const t = setup()
    t.saver.change(model('A'))
    await vi.advanceTimersByTimeAsync(2000)
    t.saver.change(model('B'))
    await vi.advanceTimersByTimeAsync(2000)
    expect(t.bases()).toEqual(['v0', 'v1'])
  })

  test('a 409 stops saving and reports a conflict', async () => {
    const t = setup([{ ok: false, status: 409 }])
    t.saver.change(model('A'))
    await vi.advanceTimersByTimeAsync(2000)
    expect(t.last().conflict).toBe(true)
    t.saver.change(model('B'))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(t.sent).toHaveLength(1)
    // Nothing left to wait for: the Reload the banner asks for must not bring up "leave site?" (B-09).
    expect(t.saver.pending).toBe(false)
  })

  test('a project that is gone (404) is not retried', async () => {
    const t = setup([{ ok: false, status: 404 }])
    t.saver.change(model('A'))
    await vi.advanceTimersByTimeAsync(120_000)
    expect(t.sent).toHaveLength(1)
    expect(t.last().failed).toBe(true)
    expect(t.last().gone).toBe(true)
    expect(t.saver.pending).toBe(false)
  })

  test('the keepalive cap counts bytes, not characters', async () => {
    const t = setup()
    t.saver.change({ projectId: 'p', name: 'A', note: 'ü'.repeat(35_000) } as unknown as EditorModel) // 35 000 characters, 70 000 bytes
    await t.saver.flush({ keepalive: true })
    expect(t.sent.map((s) => s.keepalive)).toEqual([false])
  })

  test('flush saves at once; with keepalive only a body under 60 000 characters is sent keepalive', async () => {
    const t = setup()
    t.saver.change(model('A'))
    await t.saver.flush({ keepalive: true })
    t.saver.change(model('B', true))
    await t.saver.flush({ keepalive: true })
    expect(t.sent.map((s) => s.keepalive)).toEqual([true, false])
  })

  test('exclusive (the export) waits for a running save, saves through its own call, and holds autosave meanwhile', async () => {
    const t = setup(['hang'])
    t.saver.change(model('A'))
    await vi.advanceTimersByTimeAsync(2000)
    let exportBase: string | null = null
    let finishExport!: (r: PutResult) => void
    const done = t.saver.exclusive(model('E'), (b) => { exportBase = b; return new Promise<PutResult>((r) => { finishExport = r }) })
    t.held[0]({ ok: true, modifiedAt: 'v1' })
    await vi.advanceTimersByTimeAsync(0)
    expect(exportBase).toBe('v1')
    t.saver.change(model('F'))
    await vi.advanceTimersByTimeAsync(5000)
    expect(t.names()).toEqual(['A']) // held while the export saves
    finishExport({ ok: true, modifiedAt: 'v2' })
    await done
    await vi.advanceTimersByTimeAsync(2000)
    expect(t.names()).toEqual(['A', 'F'])
    expect(t.bases()).toEqual(['v0', 'v2'])
  })

  test('an export request that throws keeps the model it was to save, and autosave retries it (final review #3)', async () => {
    const t = setup()
    const m = model('A')
    t.saver.change(m)
    await expect(t.saver.exclusive(m, () => Promise.reject(new TypeError('Failed to fetch')))).rejects.toThrow('Failed to fetch')
    expect(t.saver.pending).toBe(true)
    expect(t.last().failed).toBe(true)
    await vi.advanceTimersByTimeAsync(5000)
    expect(t.names()).toEqual(['A'])
    expect(t.saver.pending).toBe(false)
  })
})
