import { describe, expect, test } from 'vitest'
import { isProResFile } from './GalleryVideo'

describe('a clip the browser shows no picture of (B-44)', () => {
  test('a .mov without a picture is said to be ProRes; one that plays, and any other clip, is not', () => {
    expect(isProResFile('film.mov', 0)).toBe(true)
    expect(isProResFile('FILM.MOV', 0)).toBe(true)
    expect(isProResFile('phone.mov', 1920)).toBe(false)
    expect(isProResFile('sound-only.mp4', 0)).toBe(false)
  })
})
