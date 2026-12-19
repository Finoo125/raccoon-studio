import { afterEach, describe, expect, it, vi } from 'vitest'

// The hook outside React: refs and state as plain values (the guard under test is a ref).
vi.mock('react', () => ({
  useRef: <T,>(v: T) => ({ current: v }),
  useState: <T,>(v: T) => [v, () => {}],
  useEffect: () => {},
}))

const { useMicRecorder } = await import('./useMicRecorder')

afterEach(() => vi.unstubAllGlobals())

describe('useMicRecorder', () => {
  it('opens one microphone stream for a double click on Record', async () => {
    let open!: (s: MediaStream) => void
    const getUserMedia = vi.fn(() => new Promise<MediaStream>((r) => { open = r }))
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
    vi.stubGlobal('MediaRecorder', class { state = 'recording'; mimeType = ''; start() {}; stop() {} })
    const mic = useMicRecorder()
    void mic.start()
    expect(await mic.start()).toBeNull() // the second click, while the first still waits for the browser
    open({ getTracks: () => [] } as unknown as MediaStream)
    await Promise.resolve()
    expect(await mic.start()).toBeNull() // and while it records
    expect(getUserMedia).toHaveBeenCalledTimes(1)
  })
})
