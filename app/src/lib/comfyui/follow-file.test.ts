import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

vi.mock('@/lib/logging/logger', () => ({ log: vi.fn() }))
const { followFile } = await import('./server-state')
const file = path.join(os.tmpdir(), `follow-${process.pid}.log`)

describe('followFile (B-39)', () => {
  afterEach(() => { vi.useRealTimers(); fs.rmSync(file, { force: true }) })

  it('hands over whole lines as the file grows, a split character intact, and the last one at the stop', () => {
    vi.useFakeTimers()
    const lines: string[] = []
    fs.writeFileSync(file, 'first\nsec')
    const stop = followFile(file, (l) => lines.push(l))
    vi.advanceTimersByTime(300)
    expect(lines).toEqual(['first'])
    const word = Buffer.from('ond ü\n')
    fs.appendFileSync(file, word.subarray(0, 5)) // half of the ü
    vi.advanceTimersByTime(300)
    fs.appendFileSync(file, Buffer.concat([word.subarray(5), Buffer.from('tail')]))
    vi.advanceTimersByTime(300)
    expect(lines).toEqual(['first', 'second ü'])
    stop()
    expect(lines).toEqual(['first', 'second ü', 'tail'])
  })
})
