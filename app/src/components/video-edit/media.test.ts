import { afterEach, describe, expect, test, vi } from 'vitest'

const toast = vi.hoisted(() => ({ warning: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
const { importFile } = await import('./media')
const { importAsset } = await import('./ways-in')

const answer = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })))

describe('importing a clip', () => {
  afterEach(() => { vi.unstubAllGlobals(); toast.warning.mockClear() })
  const file = new File(['x'], 'text.mp4')

  test("a file that can not be read shows the server's own line (B-47)", async () => {
    answer(500, { error: 'text.mp4 is not a video this studio can read' })
    await expect(importFile('p', file)).rejects.toThrow(new Error('text.mp4 is not a video this studio can read'))
    await expect(importAsset('p', 'video/H3/text.mp4')).rejects.toThrow(new Error('text.mp4 is not a video this studio can read'))
  })

  test('any other refusal names the file', async () => {
    answer(403, { error: 'Forbidden' })
    await expect(importFile('p', file)).rejects.toThrow(new Error('Could not import text.mp4'))
    await expect(importAsset('p', 'video/H3/text.mp4')).rejects.toThrow(new Error('text.mp4 could not be added'))
  })

  test('a cut-off clip is taken, and said so (B-45)', async () => {
    answer(201, { asset: { id: 'a' }, notice: 'cut.mp4 is cut off' })
    expect(await importFile('p', file)).toEqual({ id: 'a' })
    expect(await importAsset('p', 'video/H3/cut.mp4')).toEqual({ id: 'a' })
    expect(toast.warning.mock.calls).toEqual([['cut.mp4 is cut off'], ['cut.mp4 is cut off']])
  })
})
