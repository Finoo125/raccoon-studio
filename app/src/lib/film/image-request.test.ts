import { describe, it, expect } from 'vitest'
import { workflows } from '@/lib/workflows'
import { QWEN21_SHEET_PROMPT } from '@/lib/workflows/qwen21'
import type { Installed } from './image-tasks'
import { filmImagePlan, outpaintSides, TASK_INSTRUCTIONS, type FilmImagePlan } from './image-request'

const ALL: Installed = {
  unet: workflows.map((w) => w.baseModel),
  checkpoint: [],
  lora: [...workflows.flatMap((w) => (w.requiredLora ? [w.requiredLora] : [])), 'Krea2_TextFusion_Refusal_Reduction.safetensors'],
  vae: ['sdxl_vae.safetensors'],
  textEncoder: workflows.flatMap((w) => (w.enhancerFile ? [w.enhancerFile] : [])),
  upscale: ['4x-UltraSharp.pth'],
  swap: ['inswapper_128.onnx'],
}
const BIG = { vramGb: 31.8, installed: ALL }
const SMALL = { vramGb: 12, installed: ALL }
const OUT = 'film/0b6c2c1e-1111-4222-8333-944455556666/a.png'

const plan = (body: unknown, ctx: Parameters<typeof filmImagePlan>[1] = BIG): FilmImagePlan => {
  const r = filmImagePlan(body, ctx)
  if ('error' in r) throw new Error(r.error)
  return r
}
const refusal = (body: unknown, ctx: Parameters<typeof filmImagePlan>[1] = BIG) => {
  const r = filmImagePlan(body, ctx)
  return 'error' in r ? r.error : null
}

describe('filmImagePlan', () => {
  it('accepts a new picture', () => {
    const p = plan({ task: 'new', prompt: 'a red kite', seed: 1 })
    expect(p.engine).toBe('qwen21')
    expect(p.params.seed).toBe(1)
    expect(p.params.prompt).toBe('a red kite')
    expect(p.dropped).toEqual([])
  })

  it('a new picture gets the film shape within the preset budget', () => {
    const p = plan({ task: 'new', prompt: 'a red kite', seed: 1, aspect: 16 / 9 })
    expect([p.params.width, p.params.height]).toEqual([1360, 768])
  })

  it('orders references place first', () => {
    const p = plan({
      task: 'new', prompt: 'Mara cooks', seed: 1, references: [
        { file: 'film/mara-face.png', role: 'face' },
        { file: 'film/mara-sheet.png', role: 'character' },
        { file: 'film/kitchen.png', role: 'place' },
      ],
    })
    expect(p.engine).toBe('qwen21-edit')
    expect(p.params.qwenReferences).toEqual(['film/kitchen.png', 'film/mara-sheet.png'])
    expect(p.followUp).toBeUndefined()
  })

  it('a new picture sends a person\'s sheet without their face close-up (Qwen drew them twice, plan 1B Task 6)', () => {
    const p = plan({ task: 'new', prompt: 'x', seed: 1, references: [
      { file: 'film/mara-face.png', role: 'face', name: 'Mara' },
      { file: 'film/tom-face.png', role: 'face', name: 'Tom' },
      { file: 'film/mara-sheet.png', role: 'character', name: 'Mara' },
    ] })
    // No place: the character leads (spec §5.2).
    expect(p.params.qwenReferences).toEqual(['film/mara-sheet.png', 'film/tom-face.png'])
    expect(p.dropped).toEqual([{ file: 'film/mara-face.png', role: 'face', name: 'Mara' }])
    // An edit keeps both: it was measured with both.
    const edit = plan({ task: 'angle', source: 'film/s.png', seed: 1, references: [
      { file: 'film/mara-face.png', role: 'face' }, { file: 'film/mara-sheet.png', role: 'character' },
    ] })
    expect(edit.params.qwenReferences).toEqual(['film/s.png', 'film/mara-sheet.png', 'film/mara-face.png'])
  })

  it('no place: character first, expand follows', () => {
    const p = plan({
      task: 'new', prompt: 'Mara waves', seed: 1, aspect: 16 / 9, shape: 'place', references: [
        { file: 'film/mara-face.png', role: 'face' },
        { file: 'film/mara-sheet.png', role: 'character' },
      ],
    })
    expect(p.params.qwenReferences).toEqual(['film/mara-sheet.png'])
    expect(p.followUp).toEqual({ task: 'expand', aspect: 16 / 9 })
  })

  const MARA = [
    { file: 'film/mara-face.png', role: 'face' },
    { file: 'film/mara-sheet.png', role: 'character' },
    { file: 'film/kitchen.png', role: 'place' },
  ]

  it('by default an empty canvas in the film shape goes first (measured best, plan 1B Task 6)', () => {
    const p = plan({ task: 'new', prompt: 'Mara cooks.', seed: 1, aspect: 16 / 9, references: MARA })
    expect(p.canvas).toEqual({ file: 'film/canvas-1360x768.png', width: 1360, height: 768 })
    expect(p.params.qwenReferences).toEqual(['film/canvas-1360x768.png', 'film/kitchen.png', 'film/mara-sheet.png'])
    expect(p.params.prompt).toBe('Picture 1 is an empty canvas in the shape of the film frame: fill all of it with the scene. '
      + 'Picture 2 shows the place. Picture 3 shows a person: the whole figure and outfit. Show each person once. Mara cooks.')
    expect(p.followUp).toBeUndefined()
  })

  it('a new picture says what each picture is, by name', () => {
    // Raccoon orders the pictures, so Film Studio's words can name no picture numbers.
    const p = plan({ task: 'new', prompt: 'Mara hands Tom a cup.', seed: 1, shape: 'place', aspect: 16 / 9, references: [
      { file: 'film/mara-face.png', role: 'face', name: 'Mara' },
      { file: 'film/tom-face.png', role: 'face', name: 'Tom' },
      { file: 'film/mara-sheet.png', role: 'character', name: 'Mara' },
      { file: 'film/kitchen.png', role: 'place', name: 'the kitchen' },
    ] })
    expect(p.params.qwenReferences).toEqual(['film/kitchen.png', 'film/tom-face.png', 'film/mara-sheet.png'])
    expect(p.params.prompt).toBe('Picture 1 shows the place, the kitchen. Picture 2 shows Tom: the face close-up. '
      + 'Picture 3 shows Mara: the whole figure and outfit. Show each person once. Mara hands Tom a cup.')
  })

  it('pictures without people need no person rule; an edit keeps the patron\'s words as they are', () => {
    expect(plan({ task: 'new', prompt: 'A mug on the table.', seed: 1, references: [{ file: 'film/mug.png', role: 'prop', name: 'the blue mug' }] })
      .params.prompt).toBe('Picture 1 shows the blue mug. A mug on the table.')
    expect(plan({ task: 'change', source: 'film/a.png', seed: 1, prompt: 'make it red', references: [{ file: 'film/b.png', role: 'look' }] })
      .params.prompt).toBe('make it red. Keep everything else exactly the same.')
  })

  it('the canvas takes a picture slot: the cap drops the last reference', () => {
    const extra = [{ file: 'film/knife.png', role: 'prop' }, { file: 'film/mug.png', role: 'prop' }]
    const p = plan({ task: 'new', prompt: 'x', seed: 1, aspect: 16 / 9, references: [...MARA, ...extra] })
    expect(p.params.qwenReferences).toEqual(['film/canvas-1360x768.png', 'film/kitchen.png', 'film/mara-sheet.png', 'film/knife.png'])
    expect(p.dropped).toEqual([{ file: 'film/mara-face.png', role: 'face' }, { file: 'film/mug.png', role: 'prop' }])
  })

  it('no aspect, no canvas: the place leads', () => {
    const p = plan({ task: 'new', prompt: 'x', seed: 1, references: MARA })
    expect(p.canvas).toBeUndefined()
    expect(p.params.qwenReferences?.[0]).toBe('film/kitchen.png')
  })

  it('shape expand: the character leads even with a place, and expand follows', () => {
    const p = plan({ task: 'new', prompt: 'x', seed: 1, aspect: 16 / 9, shape: 'expand', references: MARA })
    expect(p.params.qwenReferences).toEqual(['film/mara-sheet.png', 'film/kitchen.png'])
    expect(p.followUp).toEqual({ task: 'expand', aspect: 16 / 9 })
  })

  it('shape place: the place leads, no canvas, no expand', () => {
    const p = plan({ task: 'new', prompt: 'x', seed: 1, aspect: 16 / 9, shape: 'place', references: MARA })
    expect(p.params.qwenReferences?.[0]).toBe('film/kitchen.png')
    expect(p.canvas).toBeUndefined()
    expect(p.followUp).toBeUndefined()
  })

  it('change keeps everything else (MOSS Edit changed nothing without it, plan 1B Task 6)', () => {
    expect(plan({ task: 'change', source: 'film/a.png', seed: 1, prompt: 'make her jacket blue' }).params.prompt)
      .toBe('make her jacket blue. Keep everything else exactly the same.')
    expect(plan({ task: 'change', source: 'film/a.png', seed: 1, prompt: 'Make it night.' }).params.prompt)
      .toBe('Make it night. Keep everything else exactly the same.')
  })

  it('edit cap is 3 references', () => {
    const refs = ['a', 'b', 'c', 'd', 'e'].map((n) => ({ file: `film/${n}.png`, role: 'prop' }))
    const p = plan({ task: 'angle', source: 'film/shot.png', seed: 1, references: refs })
    expect(p.params.qwenReferences).toEqual(['film/shot.png', 'film/a.png', 'film/b.png', 'film/c.png'])
    expect(p.dropped).toEqual([{ file: 'film/d.png', role: 'prop' }, { file: 'film/e.png', role: 'prop' }])
  })

  it('sheet on Qwen sets the sheet chip, and the chip takes picture 1 only', () => {
    const p = plan({ task: 'sheet', source: 'film/mara.png', seed: 1, references: [{ file: 'film/mara-face.png', role: 'face' }] })
    expect(p.engine).toBe('qwen21-edit')
    expect(p.params.editChip).toBe('sheet')
    expect(p.params.prompt).toBe(QWEN21_SHEET_PROMPT)
    expect(p.params.qwenReferences).toEqual(['film/mara.png'])
    expect(p.dropped).toEqual([{ file: 'film/mara-face.png', role: 'face' }])
  })

  it('sheet on a 12 GB card goes to Klein Edit without a chip', () => {
    const p = plan({ task: 'sheet', source: 'film/mara.png', seed: 1 }, SMALL)
    expect(p.engine).toBe('klein-edit')
    expect(p.params.editChip).toBeUndefined()
    // Klein's upsampler is required and installed: it is filled in, as the form does.
    expect(p.params.enhancerFile).toBe('qwen3.5_9b_flux3_prompt_upsampler_w4a8.safetensors')
  })

  it('an instruction task starts with its wording, then the detail', () => {
    const p = plan({ task: 'relight', source: 'film/shot.png', seed: 1, prompt: 'warm evening light from the left' })
    expect(p.params.prompt).toBe(`${TASK_INSTRUCTIONS.relight} warm evening light from the left`)
  })

  it('an empty place asks for no people', () => {
    const p = plan({ task: 'empty-place', prompt: 'a small kitchen', seed: 1 })
    expect(p.params.prompt).toBe('a small kitchen, no people, empty, clear light')
  })

  it('Klein lineage blocks face from card', () => {
    const body = { task: 'face-from-card', source: OUT, faces: ['film/mara-face.png'], seed: 1 }
    expect(refusal({ ...body, sourceLineage: ['qwen21-edit', 'klein-edit'] })).toMatch(/licen[cs]e/i)
    expect(refusal({ ...body, sourceLineage: ['klein'] })).toMatch(/licen[cs]e/i)
    // The card's face counts too: a swap embeds the source face, which is biometric processing of a Klein output.
    expect(refusal({ ...body, sourceLineage: ['qwen21'], facesLineage: [['klein-edit']] })).toMatch(/licen[cs]e/i)
    expect(refusal({ ...body, facesLineage: [['qwen21-edit'], ['qwen21']] })).toBe('Invalid facesLineage: one per face')
    expect(refusal({ task: 'angle', source: 'film/a.png', seed: 1, facesLineage: [['qwen21']] })).toBe('facesLineage is for face-from-card only')
    const p = plan({ ...body, sourceLineage: ['qwen21'], facesLineage: [['qwen21-edit']] })
    expect(p.engine).toBe('face-swap')
    expect(p.params.baseImage).toBe(`${OUT} [output]`)
    expect(p.params.inputImage).toBe('film/mara-face.png')
  })

  it('refuses what it cannot do', () => {
    expect(refusal({ task: 'new', prompt: 'x', seed: 1, colour: 'red' })).toBe('Unknown field: colour')
    expect(refusal({ task: 'inpaint', prompt: 'a cat', source: 'film/a.png', seed: 1 })).toBe('Missing mask')
    expect(refusal({ task: 'face-from-card', source: 'film/a.png', faces: ['film/f1.png', 'film/f2.png'], seed: 1 })).toMatch(/one person/)
    expect(refusal({ task: 'angle', source: '../secret.png', seed: 1 })).toBe('Invalid source')
    expect(refusal({ task: 'angle', source: 'film/a.png', seed: 1, count: 5 })).toBe('Invalid count')
    expect(refusal({ task: 'new', prompt: 'x', seed: 1, aspect: 9 })).toBe('Invalid aspect')
    expect(refusal({ task: 'new', seed: 1 })).toBe('Missing prompt')
    expect(refusal({ task: 'new', prompt: '  ', seed: 1 })).toBe('Missing prompt')
    expect(refusal({ task: 'angle', seed: 1 })).toBe('Missing source')
    expect(refusal({ task: 'new', prompt: 'x' })).toBe('Missing seed')
    expect(refusal({ task: 'new', prompt: 'x', seed: 1, references: [{ file: 'film/a.png', role: 'pet' }] })).toBe('Invalid references')
    expect(refusal({ task: 'expand', source: 'film/a.png', seed: 1 })).toBe('Missing expand or aspect')
    expect(refusal({ task: 'angle', source: 'film/a.png', seed: 1, mask: 'film/m.png' })).toBe('mask is for inpaint only')
    // A shape or speed the task never reads is a caller's mistake too, not something to ignore.
    expect(refusal({ task: 'change', prompt: 'x', source: 'film/a.png', seed: 1, shape: 'place' })).toBe('shape is for new only')
    expect(refusal({ task: 'angle', source: 'film/a.png', seed: 1, speed: 'fast' })).toBe('speed is for new, empty-place only')
    expect(refusal({ task: 'new', prompt: 'x', seed: 1, shape: 'round' })).toBe('Invalid shape')
    expect(refusal({ task: 'new', prompt: 'x', seed: 1, references: [{ file: 'film/a.png', role: 'face', name: '' }] })).toBe('Invalid references')
  })

  it('an engine that is not installed answers what is missing', () => {
    const noKlein = { ...ALL, unet: ALL.unet.filter((f) => !f.startsWith('flux3-image-klein')) }
    const r = filmImagePlan({ task: 'angle', source: 'film/a.png', seed: 1 }, { vramGb: 12, installed: noKlein })
    expect(r).toMatchObject({ missing: ['flux3-image-klein-int8-convrot.safetensors'] })
  })

  it('an output source is annotated', () => {
    expect(plan({ task: 'angle', source: OUT, seed: 1 }).params.qwenReferences?.[0]).toBe(`${OUT} [output]`)
    expect(plan({ task: 'angle', source: 'film/abc.png', seed: 1 }).params.qwenReferences?.[0]).toBe('film/abc.png')
  })

  it('inpaint redraws the masked region on Z-Image Turbo, without the hires pass', () => {
    const p = plan({ task: 'inpaint', prompt: 'a cat', source: OUT, mask: 'film/m.png', seed: 1 })
    expect(p.engine).toBe('z-image-turbo')
    expect(p.params).toMatchObject({ baseImage: `${OUT} [output]`, editMode: 'inpaint', maskImage: 'film/m.png', upscale: false })
  })

  it('expand by sides, or to an aspect from the source size', () => {
    const sides = { left: 64, top: 0, right: 64, bottom: 0 }
    expect(plan({ task: 'expand', source: 'film/a.png', seed: 1, expand: sides }).params)
      .toMatchObject({ editMode: 'outpaint', outpaint: { ...sides, feather: 24 }, upscale: false })
    const toWide = plan({ task: 'expand', source: 'film/a.png', seed: 1, aspect: 16 / 9 },
      { ...BIG, sourceSize: { width: 1000, height: 1000 } })
    expect(toWide.params.outpaint).toEqual({ left: 389, top: 0, right: 389, bottom: 0, feather: 24 })
  })

  it('Krea2 gets its refusal LoRA when installed, SDXL its fp16-fix VAE', () => {
    expect(plan({ task: 'new', prompt: 'x', seed: 1, model: 'krea2-turbo' }).params.krea2RefusalLora)
      .toBe('Krea2_TextFusion_Refusal_Reduction.safetensors')
    expect(plan({ task: 'new', prompt: 'x', seed: 1, model: 'krea2-turbo' }, { ...BIG, installed: { ...ALL, lora: [] } }).params.krea2RefusalLora)
      .toBeUndefined()
    expect(plan({ task: 'new', prompt: 'x', seed: 1, model: 'sdxl' }).params.sdxlVae).toBe('sdxl_vae.safetensors')
  })

  it('refuses an Advanced model the task cannot use instead of running another one', () => {
    expect(filmImagePlan({ task: 'angle', source: 'film/a.png', seed: 1, model: 'klein' }, BIG)).toEqual({ error: 'klein cannot do angle' })
    expect(filmImagePlan({ task: 'new', prompt: 'x', seed: 1, model: 'qwen21-edit' }, BIG))
      .toEqual({ error: 'qwen21-edit cannot do new without references' })
    expect(filmImagePlan({ task: 'upscale', source: 'film/a.png', seed: 1, model: 'z-image-turbo' }, BIG))
      .toEqual({ error: 'z-image-turbo cannot do upscale' })
  })

  it('references a task cannot use are reported as dropped', () => {
    const p = plan({ task: 'upscale', source: 'film/a.png', seed: 1, references: [{ file: 'film/b.png', role: 'look' }] })
    expect(p.engine).toBe('upscale')
    expect(p.dropped).toEqual([{ file: 'film/b.png', role: 'look' }])
  })
})

describe('outpaintSides', () => {
  it('pads the short way, split evenly', () => {
    expect(outpaintSides(1000, 1000, 2)).toEqual({ left: 500, top: 0, right: 500, bottom: 0 })
    expect(outpaintSides(1600, 900, 1)).toEqual({ left: 0, top: 350, right: 0, bottom: 350 })
    expect(outpaintSides(1000, 1000, 1)).toEqual({ left: 0, top: 0, right: 0, bottom: 0 })
  })
})

describe('filmImagePlan: Advanced fields (Picture Studio Pro)', () => {
  const NEW = { task: 'new', prompt: 'x', seed: 1 }
  const LORAS = { ...BIG, installed: { ...ALL, lora: [...ALL.lora, 'a.safetensors', 'b.safetensors'] }, loraFamilies: { 'a.safetensors': 'qwen21', 'b.safetensors': 'zimage' } as const }

  it('width and height size a new picture exactly: no 1.5× finishing pass on top', () => {
    const p = plan({ ...NEW, width: 1920, height: 1088 })
    expect([p.params.width, p.params.height]).toEqual([1920, 1088])
    // Live run (Film Studio Pro plan, Task 8): with the pass on, 1920×1088 came out 2880×1632.
    expect(p.params.upscale).toBe(false)
    expect(plan({ ...NEW, aspect: 16 / 9 }).params.upscale).not.toBe(false)
  })

  it('width and height make the canvas that size', () => {
    const p = plan({ ...NEW, width: 1920, height: 1088, references: [{ file: 'film/m.png', role: 'character', name: 'Mara' }] })
    expect(p.canvas).toEqual({ file: 'film/canvas-1920x1088.png', width: 1920, height: 1088 })
  })

  it('refuses size, steps and LoRAs where they do not belong', () => {
    expect(refusal({ ...NEW, width: 1920 })).toMatch(/together/)
    expect(refusal({ ...NEW, width: 1920, height: 1088, aspect: 16 / 9 })).toMatch(/not both/)
    expect(refusal({ ...NEW, width: 1000, height: 1088 })).toBe('Invalid width')
    expect(refusal({ task: 'change', prompt: 'x', seed: 1, source: 'film/a.png', width: 1920, height: 1088 })).toMatch(/width is for new, empty-place only/)
    expect(refusal({ task: 'upscale', seed: 1, source: 'film/a.png', steps: 12 })).toMatch(/steps is for/)
    expect(refusal({ ...NEW, loras: Array.from({ length: 6 }, () => ({ name: 'a.safetensors' })) })).toBe('Invalid loras')
  })

  it('steps change the step count only', () => {
    const p = plan({ ...NEW, steps: 12 })
    expect(p.params).toMatchObject({ expertMode: true, steps: 12 })
    expect([p.params.cfg, p.params.sampler, p.params.scheduler]).toEqual([undefined, undefined, undefined])
  })

  it('grain: false leaves the film grain out, on a picture a model draws', () => {
    const change = { task: 'change', source: 'film/a.png', prompt: 'x', seed: 1 }
    expect(refusal({ ...change, grain: false })).toBeNull()
    expect(refusal({ task: 'new', prompt: 'x', seed: 1, grain: false })).toBeNull()
    expect(refusal({ ...change, grain: true })).toBe('Invalid grain')
    expect(refusal({ task: 'upscale', source: 'film/a.png', seed: 1, grain: false })).toMatch(/^grain is for /)
  })
  it('detailer: false turns the face detailer off on a change only', () => {
    const CHANGE = { task: 'change', prompt: 'x', seed: 1, source: 'film/a.png' }
    expect(refusal({ ...CHANGE, detailer: false })).toBeNull()
    expect(refusal({ ...NEW, detailer: false })).toBe('detailer is for change only')
    expect(refusal({ ...CHANGE, detailer: true })).toBe('Invalid detailer')
    expect(plan({ ...CHANGE, detailer: false }).params.detailer).toBe(false)
    expect('detailer' in plan(CHANGE).params).toBe(false)
  })

  it('LoRAs must fit the engine', () => {
    expect(plan({ ...NEW, loras: [{ name: 'a.safetensors', strength: 0.8 }] }, LORAS).params.loras).toEqual([{ name: 'a.safetensors', strength: 0.8 }])
    expect(plan({ ...NEW, loras: [{ name: 'a.safetensors' }] }, LORAS).params.loras).toEqual([{ name: 'a.safetensors', strength: 1 }])
    expect(refusal({ ...NEW, loras: [{ name: 'b.safetensors' }] }, LORAS)).toMatch(/does not fit qwen21/)
    expect(refusal({ ...NEW, loras: [{ name: 'gone.safetensors' }] }, LORAS)).toMatch(/does not fit/)
  })
})

describe('filmImagePlan: the Krea polish', () => {
  const POLISHED = { ...ALL, vae: [...ALL.vae, 'qwen_image_vae.safetensors'], textEncoder: [...ALL.textEncoder, 'qwen3vl_4b_fp8_scaled.safetensors'] }
  const change = { task: 'change', prompt: 'Change only the pose', source: OUT, seed: 1 }
  it('takes polish: { words } on sampled tasks only', () => {
    expect(refusal({ ...change, polish: { words: 'a photo' } }, { vramGb: 31.8, installed: POLISHED })).toBeNull()
    for (const bad of [{ words: '' }, { words: '   ' }, { words: 'x', more: 1 }, 'x', { words: 'x'.repeat(20_001) }]) {
      expect(refusal({ ...change, polish: bad }, { vramGb: 31.8, installed: POLISHED })).not.toBeNull()
    }
    expect(refusal({ task: 'upscale', source: OUT, seed: 1, polish: { words: 'a photo' } })).not.toBeNull()
  })
  it('polishes a Qwen picture, with the words trimmed', () => {
    expect(plan({ ...change, polish: { words: ' a photo ' } }, { vramGb: 31.8, installed: POLISHED }).polish).toBe('a photo')
  })
  it('leaves a small card engine alone', () => {
    const r = plan({ ...change, polish: { words: 'a photo' } }, { vramGb: 12, installed: POLISHED })
    expect(r.engine).not.toMatch(/^qwen21/)
    expect(r.polish).toBeUndefined()
  })
  it('turns HiRes off: the polish is the finishing pass (review I3)', () => {
    const r = plan({ task: 'new', prompt: 'a lagoon', seed: 1, aspect: 16 / 9, polish: { words: 'a lagoon' } }, { vramGb: 31.8, installed: POLISHED })
    expect(r.engine).toBe('qwen21')
    expect(r.params.upscale).toBe(false)
    expect(plan({ task: 'new', prompt: 'a lagoon', seed: 1, aspect: 16 / 9 }, { vramGb: 31.8, installed: POLISHED }).params.upscale).not.toBe(false)
  })
  it('names what the polish is missing', () => {
    const r = filmImagePlan({ ...change, polish: { words: 'a photo' } }, { vramGb: 31.8, installed: { ...POLISHED, upscale: [] } })
    expect(r).toMatchObject({ missing: ['4x-UltraSharp.pth'] })
  })
})
