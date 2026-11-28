import { describe, expect, it } from 'vitest'
import { presetNameById, presetGroupsOn, presetsOn, pageOf, type ImagePage } from './preset-families'

describe('preset families', () => {
  it('resolves the Models catalog ids, and nothing else', () => {
    expect(presetNameById('z-image-turbo')).toEqual({ family: 'Z-Image', variant: 'Turbo' })
    expect(presetNameById('qwen21')).toEqual({ family: 'Qwen 2.1', variant: 'Base' })
    expect(presetNameById('ltx23')).toBeUndefined()
  })

  it('splits presets by page: edit presets live on Edit Image only', () => {
    const g = (p: ImagePage) => presetGroupsOn(p).map((x) => `${x.label}: ${x.presets.map((y) => y.variant).join('|')}`)
    expect(g('image')).toEqual(['Anima: Base|Turbo', 'Krea2: Turbo|RAW', 'Qwen 2.1: Turbo|Base', 'MOSS: Image|Turbo', 'FLUX 3: Klein', 'MiniMax H3: Image', 'Z-Image: Turbo', 'SDXL: Base|Pony|Illustrious'])
    expect(g('edit')).toEqual(['Qwen 2.1: Edit', 'MOSS: Edit', 'FLUX 3: Klein Edit', 'MiniMax H3: Image Edit'])
    expect(presetsOn('edit')).toBe(presetsOn('edit')) // stable: the form uses it in effect deps
    expect(presetGroupsOn('image')).toBe(presetGroupsOn('image'))
  })

  // Review Focus 1, 3, 4
  it('pageOf: edit presets on Edit Image; everything else, unknown and missing ids too, on Generate', () => {
    expect(pageOf('qwen21-edit')).toBe('edit')
    expect(pageOf('qwen21-turbo')).toBe('image')
    expect(pageOf('ernie-turbo')).toBe('image')
    expect(pageOf(undefined)).toBe('image')
    expect(presetsOn('image').some((w) => w.id === 'qwen21-edit')).toBe(false)
  })
})
