import { describe, expect, it, vi } from 'vitest'
import { applyEditArea, EDIT_SOFT_CHOICES } from './edit-area'
import { workflows } from './index'
import type { ComfyUIPrompt } from '@/types/comfyui'
import type { GenerationParams } from '@/types/workflow'

const graph = (): ComfyUIPrompt => ({
  'x:pic:0': { class_type: 'LoadImage', inputs: { image: 'a.png', upload: 'image' } },
  'x:pic:1': { class_type: 'LoadImage', inputs: { image: 'b.png', upload: 'image' } },
  'x:enc': { class_type: 'Enc', inputs: { image: ['x:pic:0', 0], ref: ['x:pic:1', 0] } },
  'x:dec': { class_type: 'VAEDecode', inputs: { samples: ['x:enc', 0] } },
  'x:save': { class_type: 'SaveImage', inputs: { images: ['x:dec', 0], filename_prefix: 'e' } },
})
const area: Partial<GenerationParams> = {
  prompt: 'p', width: 1, height: 1, seed: 1,
  qwenReferences: ['a.png', 'b.png'], editWhere: 'area', editMask: 'm.png', editBox: { x: 10, y: 20, w: 300, h: 400 },
}
const run = (p: Partial<GenerationParams>, g = graph()) => applyEditArea(g, p as GenerationParams)

describe('applyEditArea', () => {
  // ComfyUI v0.45.3's ImageBlur refuses blur_radius > 31 or sigma > 10: every Soft edge choice must fit,
  // and a larger saved value (Regenerate of an older job) is clamped rather than refused.
  it.each([...EDIT_SOFT_CHOICES.filter((n) => n > 0), 48])('keeps Soft edge %i px inside the ImageBlur ranges', (soft) => {
    const blur = run({ ...area, editSoft: soft })['ea:blur'].inputs
    expect(blur.blur_radius).toBeGreaterThanOrEqual(1)
    expect(blur.blur_radius).toBeLessThanOrEqual(31)
    expect(blur.sigma).toBeGreaterThanOrEqual(0.1)
    expect(blur.sigma).toBeLessThanOrEqual(10)
  })
  it('leaves a whole-picture edit untouched', () => {
    expect(run({ ...area, editWhere: 'whole' })).toStrictEqual(graph())
    expect(run({ ...area, editMask: undefined })).toStrictEqual(graph())
  })
  it('leaves Character sheet and Head swap untouched', () => expect(run({ ...area, editChip: 'sheet' })).toStrictEqual(graph()))
  it('renders the crop and pastes it back through the softened mark', () => {
    const g = run({ ...area, editGrow: 8, editSoft: 12 })
    expect(g['ea:crop']).toEqual({ class_type: 'ImageCropV2', inputs: { image: ['x:pic:0', 0], crop_region: { x: 10, y: 20, width: 300, height: 400 } } })
    expect(g['x:enc'].inputs.image).toEqual(['ea:crop', 0])
    expect(g['x:enc'].inputs.ref).toEqual(['x:pic:1', 0]) // references are untouched
    expect(g['ea:mask'].inputs).toMatchObject({ image: 'm.png', channel: 'red' })
    expect(g['ea:mcrop'].inputs).toMatchObject({ mask: ['ea:mask', 0], x: 10, y: 20, width: 300, height: 400 })
    expect(g['ea:grow'].inputs).toMatchObject({ mask: ['ea:mcrop', 0], expand: 8 })
    expect(g['ea:blur'].inputs).toMatchObject({ image: ['ea:mimg', 0], blur_radius: 12 })
    expect(g['ea:soft'].inputs).toMatchObject({ image: ['ea:blur', 0], channel: 'red' })
    expect(g['ea:scale:x:save'].inputs).toMatchObject({ image: ['x:dec', 0], width: 300, height: 400 })
    expect(g['ea:comp:x:save'].inputs).toMatchObject({
      destination: ['x:pic:0', 0], source: ['ea:scale:x:save', 0], x: 10, y: 20, resize_source: false, mask: ['ea:soft', 0],
    })
    expect(g['x:save'].inputs.images).toEqual(['ea:comp:x:save', 0])
  })
  it('skips the blur when the soft edge is 0', () => {
    const g = run({ ...area, editSoft: 0 })
    expect(g['ea:blur']).toBeUndefined()
    expect(g['ea:soft'].inputs.image).toEqual(['ea:mimg', 0])
  })
  it('uses grow 8 and soft edge 12 by default', () => {
    const g = run(area)
    expect(g['ea:grow'].inputs.expand).toBe(8)
    expect(g['ea:blur'].inputs.blur_radius).toBe(12)
  })
  it('works on every edit preset: picture 1 feeds only the crop and the paste-back', () => {
    for (const id of ['qwen21-edit', 'moss-edit', 'klein-edit', 'h3-image-edit']) {
      const w = workflows.find((x) => x.id === id)!
      const g = w.buildPrompt({ ...w.defaultParams, ...area, prompt: 'make it red' } as GenerationParams)
      const loader = Object.entries(g).find(([, n]) => n.class_type === 'LoadImage' && n.inputs.image === 'a.png')![0]
      const readers = Object.entries(g).filter(([, n]) => Object.values(n.inputs).some((v) => Array.isArray(v) && v[0] === loader)).map(([k]) => k)
      expect(readers.every((k) => k === 'ea:crop' || k.startsWith('ea:comp:')), `${id}: ${readers.join(', ')}`).toBe(true)
      expect(Object.values(g).filter((n) => n.class_type === 'SaveImage').every((n) => String((n.inputs.images as unknown[])[0]).startsWith('ea:comp:')), id).toBe(true)
    }
  })
})

// The edit models render picture 1 at ~1 MP and their hi-res pass takes it to 1.5x; an area edit then scales the
// result to the marked box, so for a box of 1 MP or less the hi-res pass only costs time (part 2 review minor).
describe('the hi-res pass on an area edit', () => {
  const hires = (g: ComfyUIPrompt) => Object.keys(g).some((k) => k.startsWith('hires:'))
  it.each(['qwen21-edit', 'moss-edit', 'klein-edit'])('%s: off for a box of 1 MP or less, on for a bigger one', (id) => {
    const w = workflows.find((x) => x.id === id)!
    const p = { ...w.defaultParams, ...area, prompt: 'make it red', upscale: true } as GenerationParams
    expect(hires(w.buildPrompt({ ...p, editBox: { x: 0, y: 0, w: 1024, h: 1024 } }))).toBe(false)
    expect(hires(w.buildPrompt({ ...p, editBox: { x: 0, y: 0, w: 1400, h: 1000 } }))).toBe(true)
    expect(hires(w.buildPrompt({ ...p, editWhere: 'whole', editBox: undefined, editMask: undefined }))).toBe(true)
  })
})

describe('applyEditExpand', () => {
  const pad = { left: 144, top: 208, right: 144, bottom: 208 }
  const expand = { ...area, editWhere: 'whole' as const, editMask: undefined, editBox: undefined, editTask: 'expand' as const, editPad: pad }
  it('pads picture 1 with grey on every edit preset, and only picture 1', () => {
    for (const id of ['qwen21-edit', 'moss-edit', 'klein-edit', 'h3-image-edit']) {
      const w = workflows.find((x) => x.id === id)!
      const g = w.buildPrompt({ ...w.defaultParams, ...expand, prompt: 'more beach' } as GenerationParams)
      const loader = Object.entries(g).find(([, n]) => n.class_type === 'LoadImage' && n.inputs.image === 'a.png')![0]
      const pads = Object.entries(g).filter(([, n]) => n.class_type === 'ImagePadForOutpaint')
      expect(pads.map(([k]) => k), id).toEqual(['ex:pad'])
      expect(g['ex:pad'].inputs, id).toEqual({ image: [loader, 0], left: 144, top: 208, right: 144, bottom: 208, feathering: 0 })
      const readers = Object.entries(g).filter(([, n]) => Object.values(n.inputs).some((v) => Array.isArray(v) && v[0] === loader)).map(([k]) => k)
      expect(readers, id).toEqual(['ex:pad'])
    }
  })
  // Review Focus 5: no border stamped, or a task that is not Expand / New shape, leaves the graph as it was.
  it('leaves the graph alone without a border or for another task', () => {
    const w = workflows.find((x) => x.id === 'qwen21-edit')!
    // Qwen Edit runs the detailer by default, whose seed is drawn per build: pin Math.random so two builds compare.
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const p = { ...w.defaultParams, ...expand, prompt: 'x' } as GenerationParams
    const plain = w.buildPrompt({ ...p, editTask: undefined, editPad: undefined })
    expect(w.buildPrompt({ ...p, editTask: undefined })).toStrictEqual(plain) // a stamped border, but no Expand task
    vi.restoreAllMocks()
    expect(Object.values(w.buildPrompt({ ...p, editPad: undefined })).some((n) => n.class_type === 'ImagePadForOutpaint')).toBe(false)
    expect(Object.values(w.buildPrompt({ ...p, editTask: 'relight' })).some((n) => n.class_type === 'ImagePadForOutpaint')).toBe(false)
  })
})
