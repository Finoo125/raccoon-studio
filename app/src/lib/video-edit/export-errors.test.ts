import { describe, expect, test } from 'vitest'
import { exportErrorMessage } from './export-errors'

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`).join('\n')

describe('exportErrorMessage', () => {
  test.each([
    ['av_interleaved_write_frame(): No space left on device', 'The disk is full. Free some space and export again.'],
    ['Could not open file : Permission denied', 'Raccoon could not write the video file. Check that the output folder can be written to.'],
    ['[vist#0:0] Cannot allocate memory', 'The export ran out of memory. Try a smaller size, or fewer clips graded with the colour mixer.'],
    ['[mov,mp4] moov atom not found', 'A clip could not be read; its file may be damaged. Replace or remove it and export again.'],
    ['/x/c.mp4: Invalid data found when processing input', 'A clip could not be read; its file may be damaged. Replace or remove it and export again.'],
    ['Conversion failed!', 'The export stopped with an error.'],
  ])('%s', (stderr, message) => {
    expect(exportErrorMessage(stderr).message).toBe(message)
  })

  test('the detail is the last 15 lines', () => {
    const { detail } = exportErrorMessage(`${lines(40)}\n`)
    expect(detail.split('\n')).toHaveLength(15)
    expect(detail.endsWith('line 39')).toBe(true)
  })
})
