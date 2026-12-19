import { describe, expect, it } from 'vitest'
import { presetOnlyLink, editHref, frameEditHref, wrongPageLink } from './generate-link'

const q = (s: string) => new URLSearchParams(s)

describe('presetOnlyLink', () => {
  it('a link naming only a preset restores the session, then switches (Simple Models "Make a picture")', () => {
    expect(presetOnlyLink(q('workflow=krea2-turbo'))).toBe('krea2-turbo')
  })
  it('a gallery Edit link (?ref=) does the same', () => {
    expect(presetOnlyLink(q('workflow=qwen21-edit&ref=/x.png&chip=sheet'))).toBe('qwen21-edit')
  })
  it('a link carrying settings replaces the session instead', () => {
    for (const k of ['prompt', 'negative', 'seed', 'loras']) expect(presetOnlyLink(q(`workflow=anima&${k}=x`))).toBeNull()
  })
  it('no preset, no link', () => {
    expect(presetOnlyLink(q('prompt=a cat'))).toBeNull()
    expect(presetOnlyLink(q(''))).toBeNull()
  })
})

describe('editHref', () => {
  // Review Focus: a gallery under a non-ASCII user folder.
  it.each([
    '/api/comfyui/view?filename=a.png&subfolder=images%2FQWEN21&type=output',
    '/api/gallery/file?path=C:/Users/Jörg/Bilder/my pic #2 & more.png',
  ])('round-trips %s unchanged', (url) => {
    const href = editHref(url, 'sheet')
    expect(href.startsWith('/edit-image?')).toBe(true)
    const p = new URLSearchParams(href.slice('/edit-image?'.length))
    expect([p.get('ref'), p.get('workflow'), p.get('chip')]).toEqual([url, 'qwen21-edit', 'sheet'])
  })
  it("a plain edit link keeps the user's edit model", () => {
    const p = new URLSearchParams(editHref('/x.png').split('?')[1])
    expect([p.get('ref'), p.get('workflow'), p.get('chip')]).toEqual(['/x.png', null, null])
  })
})

// Edit Video's "Edit the first frame" (spec 2026-11-30 part 3): Edit Image on the frame, with the clip it came from.
describe('frameEditHref', () => {
  it('is an edit link carrying the clip', () => {
    const href = frameEditHref('/api/comfyui/view?filename=f.png&type=input', 'video/a b.mp4 [output]')
    const p = new URLSearchParams(href.slice('/edit-image?'.length))
    expect(href.startsWith('/edit-image?')).toBe(true)
    expect([p.get('ref'), p.get('clip'), p.get('workflow')]).toEqual(['/api/comfyui/view?filename=f.png&type=input', 'video/a b.mp4 [output]', null])
  })
})

// Review Focus 2
describe('wrongPageLink', () => {
  it('sends an edit link opened on Generate to Edit Image, query intact', () => {
    const p = q('workflow=qwen21-edit&ref=%2Fa.png&chip=sheet')
    expect(wrongPageLink('image', p)).toBe(`/edit-image?${p}`)
    expect(wrongPageLink('edit', p)).toBeNull()
  })
  it('and a picture preset opened on Edit Image back to Generate', () => {
    expect(wrongPageLink('edit', q('workflow=krea2-turbo&prompt=x'))).toBe('/generate?workflow=krea2-turbo&prompt=x')
  })
  it('leaves links without a known preset alone', () => {
    expect(wrongPageLink('image', q('prompt=x'))).toBeNull()
    expect(wrongPageLink('image', q('workflow=nope'))).toBeNull()
  })
})
