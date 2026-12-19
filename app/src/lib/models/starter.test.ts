// app/src/lib/models/starter.test.ts
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  STARTER_MODELS, NO_HARDWARE, H3_STOCK_CKPT, defaultPicks, downloadPlan, isInstalled, recommendedFor,
  starterFor, versionFor, videoFilesFor, videoStarterFor, whyNot, removalPlan, versionOnDiskMb, prismCompactFor, prismPending, downloadVersion,
} from './starter'
import type { Hardware } from '@/lib/hardware'
import { H3_REF2VA_CKPT, H3_REALISM_LORA, H3_MATTE_LORA, H3_SPARSEREF, H3_PRISM } from '@/lib/workflows/minimax-h3'
import { QWEN21_BFS_LORAS, QWEN21_TURBO_UNET } from '@/lib/workflows/qwen21'
import { IMAGE_PRESETS } from './image-presets'
import { MOSS_EDIT_LORA } from '@/lib/workflows/moss'
import { H3_IMAGE_UNET, H3_IMAGE_TE, H3_IMAGE_VAE, H3_IMAGE_PE } from '@/lib/workflows/h3-image'
import { MINIMAX_H3_ASSETS } from './minimax-h3-assets'

const card = (vramGb: number | null, ramGb = 32, gpuName = 'NVIDIA GeForce RTX 4080'): Hardware => ({ gpuName, vramGb, ramGb, freeDiskGb: 500 })
const m = (id: string) => STARTER_MODELS.find((x) => x.id === id)!

describe('the table itself', () => {
  it('every model has a downloadable file in every version', () => {
    for (const s of STARTER_MODELS) for (const v of s.versions) {
      expect(v.files.length).toBeGreaterThan(0)
      for (const f of v.files) expect(f.url).toMatch(/^https:\/\//)
    }
  })
  it('ids are unique', () => {
    expect(new Set(STARTER_MODELS.map((s) => s.id)).size).toBe(STARTER_MODELS.length)
  })
  it('the stock H3 checkpoint is the one the bundled graph loads', () => {
    const wf = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../workflows/MinimaxH3.json'), 'utf8')) as Record<string, { class_type: string; inputs: { unet_name?: string } }>
    const unet = Object.values(wf).find((n) => n.class_type === 'UNETLoader')!
    expect(unet.inputs.unet_name).toBe(H3_STOCK_CKPT)
  })
})

describe('fitting a computer', () => {
  it('an "8 GB" card that reports 7.99 still counts as 8', () => {
    expect(versionFor(m('anima-turbo'), card(7.99))).not.toBeNull()
  })
  it('a full-size photo model does not fit 8 GB, and says why', () => {
    expect(versionFor(m('krea2-turbo'), card(8))).toBeNull()
    expect(whyNot(m('krea2-turbo'), card(8))).toBe('Needs 12 GB of graphics memory — yours has 8.')
  })
  it('12 GB: Krea2 Turbo, Krea2 RAW and Z-Image fit (GGUF test 2026-10-11)', () => {
    for (const id of ['krea2-turbo', 'krea2-raw', 'z-image-turbo']) expect(whyNot(m(id), card(12))).toBeNull()
  })
  it('Qwen Edit opens Edit Image, and only edit models do', () => {
    expect(starterFor('qwen21-edit')?.opens).toEqual({ page: 'edit', preset: 'qwen21-edit' })
    expect(STARTER_MODELS.filter((x) => x.opens.page === 'edit').every((x) => x.group === 'edit')).toBe(true)
    expect(STARTER_MODELS.filter((x) => x.group === 'edit').every((x) => x.opens.page === 'edit')).toBe(true)
  })
  it('Ernie is gone from the setup (removed 2026-11-14)', () => {
    expect(STARTER_MODELS.some((m) => m.id === 'ernie-turbo')).toBe(false)
  })
  it('video needs 32 GB of RAM, and a 32 GB machine that reports 30.9 still counts', () => {
    expect(whyNot(m('h3-hybrid'), card(24, 16))).toBe('Needs 32 GB of RAM — yours has 16.')
    expect(whyNot(m('h3-hybrid'), card(24, 30.9))).toBeNull()
  })
  it('unknown graphics memory greys nothing and recommends nothing', () => {
    expect(whyNot(m('krea2-turbo'), card(null))).toBeNull()
    expect(versionFor(m('krea2-turbo'), card(null))).toBeNull()
    expect(recommendedFor('photo', card(null))).toBeNull()
    expect(defaultPicks(NO_HARDWARE, new Set())).toEqual([])
  })
})

describe('recommendations', () => {
  it('16 GB: Krea2 Turbo for photos, Anima Turbo for anime, no video yet', () => {
    expect(recommendedFor('photo', card(16))?.id).toBe('krea2-turbo')
    expect(recommendedFor('anime', card(16))?.id).toBe('anima-turbo')
    expect(recommendedFor('video', card(16))).toBeNull()
  })
  it('24 GB: H3 PRISM for video (the go-to H3 since 2026-11-24)', () => {
    expect(recommendedFor('video', card(24))?.id).toBe('h3-prism')
    expect(videoStarterFor('minimax-h3', 'prism')?.id).toBe('h3-prism')
    expect(videoFilesFor('minimax-h3', 'prism')[0]).toBe(m('h3-prism').versions[0].files[0].name)
  })
  // Owner, 2026-11-27: W6A8 for 12 and 16 GB cards only, the regular file from 24 GB.
  it('PRISM: the W6A8 file on 12–23 GB cards, the int8 file from 24, nothing below 12', () => {
    const prism = m('h3-prism')
    expect(versionFor(prism, card(11.99))?.files[0].name).toBe(H3_PRISM.compactCkpt)
    expect(versionFor(prism, card(16))?.files[0].name).toBe(H3_PRISM.compactCkpt)
    expect(versionFor(prism, card(24))?.files[0].name).toBe(H3_PRISM.ckpt)
    expect(versionFor(prism, card(10))).toBeNull()
    expect(versionFor(m('h3-eros'), card(16))).toBeNull()
  })
  it('PRISM W6A8 only on NVIDIA RTX 30-series and newer (Triton INT8 needs compute capability 8.0); an unknown card gets it', () => {
    const prism = m('h3-prism')
    const on = (gpu: string | null) => versionFor(prism, { ...card(16), gpuName: gpu })?.files[0].name
    for (const gpu of ['NVIDIA GeForce RTX 3060', 'NVIDIA GeForce RTX 5070 Ti', 'NVIDIA RTX A4000', 'NVIDIA RTX 2000 Ada Generation', null]) {
      expect(on(gpu), String(gpu)).toBe(H3_PRISM.compactCkpt)
    }
    for (const gpu of ['AMD Radeon RX 9070 XT', 'NVIDIA GeForce RTX 2080 SUPER', 'NVIDIA GeForce GTX 1080 Ti', 'Quadro RTX 5000', 'Tesla T4']) {
      expect(on(gpu), gpu).toBeUndefined()
    }
    // Not offered there, and a Download (too big is warned, not refused) takes the int8 file, never the W6A8 one.
    const amd = card(16, 32, 'AMD Radeon RX 9070 XT')
    expect(whyNot(prism, amd)).toBe('Needs 24 GB of graphics memory — yours has 16.')
    expect(downloadVersion(prism, amd).files[0].name).toBe(H3_PRISM.ckpt)
    expect(prismCompactFor(amd, new Set())).toBe(false)
    // Graphics memory unknown: the setup page, the Download button and the render all take the smaller file.
    expect(downloadVersion(prism, null).files[0].name).toBe(H3_PRISM.compactCkpt)
  })
  it('PRISM renders the file on disk, and the card\'s own version when both or neither are there', () => {
    const both = new Set([H3_PRISM.ckpt, H3_PRISM.compactCkpt])
    expect(prismCompactFor(card(16), both)).toBe(true)
    expect(prismCompactFor(card(32), both)).toBe(false)
    expect(prismCompactFor(card(32), new Set([H3_PRISM.compactCkpt]))).toBe(true)
    expect(prismCompactFor(card(16), new Set([H3_PRISM.ckpt]))).toBe(false)
    expect(prismCompactFor(card(16), new Set())).toBe(true)
    expect(prismCompactFor(card(32), null)).toBe(false)
    expect(videoFilesFor('minimax-h3', 'prism', undefined, true)[0]).toBe(H3_PRISM.compactCkpt)
    const w6 = versionFor(m('h3-prism'), card(16))!.files.filter((f) => !f.optional).map((f) => f.name)
    expect(isInstalled(m('h3-prism'), new Set(w6))).toBe(true)
  })
  it('which PRISM file is open until ComfyUI has answered, and the card too unless one file decides it (B-48)', () => {
    expect(prismPending(undefined, false, false)).toBe(true)
    expect(prismPending(undefined, false, true)).toBe(true)
    expect(prismPending(1, true, false)).toBe(false)
    expect(prismPending(2, true, false)).toBe(true)
    expect(prismPending(2, true, true)).toBe(false)
    expect(prismPending(undefined, true, true)).toBe(false) // ComfyUI could not be read: the submit says so
  })
  it('8 GB: nothing for photos, Anima for anime', () => {
    expect(recommendedFor('photo', card(8))).toBeNull()
    expect(recommendedFor('anime', card(8))?.id).toBe('anima-turbo')
  })
  // Owner, 2026-11-14: the small-card models are recommended from 12 GB without a real-card test; Krea2 and
  // Z-Image still are not recommended below 16. Klein is the pick (decision run D4, spec part 3).
  it('12 GB: FLUX 3 Klein is the photo pick; Krea2 and Z-Image fit but are not recommended', () => {
    expect(recommendedFor('photo', card(12))?.id).toBe('klein')
    expect(defaultPicks(card(12), new Set())).toEqual(['klein', 'anima-turbo'])
  })
  it('pre-ticks photo + anime, never video, and nothing already installed', () => {
    expect(defaultPicks(card(24), new Set())).toEqual(['krea2-turbo', 'anima-turbo'])
    const anima = new Set(m('anima-turbo').versions[0].files.map((f) => f.name))
    expect(defaultPicks(card(24), anima)).toEqual(['krea2-turbo'])
  })
})

describe('downloads', () => {
  it('counts a shared file once and skips files already on disk', () => {
    const turbo = m('krea2-turbo').versions[0]
    const raw = m('krea2-raw').versions[0]
    const both = downloadPlan([turbo, raw], new Set())
    const shared = turbo.files.filter((f) => raw.files.some((r) => r.name === f.name))
    expect(shared.length).toBeGreaterThan(0)
    expect(both.files.length).toBe(turbo.files.length + raw.files.length - shared.length)
    const onDisk = new Set(turbo.files.map((f) => f.name))
    expect(downloadPlan([turbo], onDisk)).toEqual({ files: [], totalMb: 0 })
  })
  it('installed means every file of a version is on disk', () => {
    const files = m('anima-turbo').versions[0].files.map((f) => f.name)
    expect(isInstalled(m('anima-turbo'), new Set(files))).toBe(true)
    expect(isInstalled(m('anima-turbo'), new Set(files.slice(1)))).toBe(false)
  })
})

describe('the Generate pages\' lookups', () => {
  it('the setup never offers or opens picture editing: no recommendation, no default tick', () => {
    expect(defaultPicks(card(32), new Set())).not.toContain('qwen21-edit')
    expect(m('qwen21-edit').samplePrompt).toBeUndefined()
  })
  it('finds the starter model of an image preset, and none for SDXL', () => {
    expect(starterFor('krea2-turbo')?.id).toBe('krea2-turbo')
    expect(starterFor('sdxl')).toBeNull()
  })
  it('H3 needs its checkpoint plus the shared encoder and VAEs', () => {
    const hybrid = videoFilesFor('minimax-h3', 'hybrid')
    expect(hybrid[0]).toBe(m('h3-hybrid').versions[0].files[0].name)
    expect(hybrid).toHaveLength(4)
    expect(videoFilesFor('minimax-h3', 'base')[0]).toBe(H3_STOCK_CKPT)
    expect(videoFilesFor('minimax-h3', undefined, 'ref2v')[0]).toBe(H3_REF2VA_CKPT)
    // Edit runs on reference conditioning, so it loads the ref2va checkpoint too (minimax-h3.ts).
    expect(videoFilesFor('minimax-h3', 'base', 'edit')[0]).toBe(H3_REF2VA_CKPT)
  })
  it('SparseRef15 needs its file, the shared files and its turbo LoRA, and has no starter download', () => {
    const files = videoFilesFor('minimax-h3', 'sparseref', 'ref2v')
    expect(files[0]).toBe(H3_SPARSEREF.ckpt)
    expect(files).toContain(H3_SPARSEREF.lora.name)
    expect(files).toHaveLength(5)
    expect(videoStarterFor('minimax-h3', 'sparseref')).toBeNull()
  })
  it('LTX and Director share one file list and one starter model', () => {
    expect(videoFilesFor('ltx23-director')).toEqual(videoFilesFor('ltx23'))
    expect(videoStarterFor('ltx23')?.id).toBe('ltx23')
    expect(videoStarterFor('minimax-h3', 'base')).toBeNull()
  })
})

describe('installed, sizes and removal', () => {
  const names = (id: string, opts: { optional?: boolean } = {}) =>
    m(id).versions[0].files.filter((f) => opts.optional === undefined || !!f.optional === opts.optional).map((f) => f.name)

  it("Krea2's built-in LoRAs and the Lenovo look LoRA are optional: a model without them is installed", () => {
    expect(names('krea2-turbo', { optional: true }).length).toBe(3)
    expect(isInstalled(m('krea2-turbo'), new Set(names('krea2-turbo', { optional: false })))).toBe(true)
  })
  it('the size on disk counts what is there', () => {
    const onDisk = new Set(names('anima-turbo'))
    const total = m('anima-turbo').versions[0].files.reduce((n, f) => n + f.sizeMb, 0)
    expect(versionOnDiskMb(m('anima-turbo'), onDisk)).toBe(total)
  })
  it('Remove keeps a file another installed model still needs', () => {
    // qwen_image_vae.safetensors is shared by Krea2 and Anima
    const onDisk = new Set([...names('krea2-turbo'), ...names('anima-turbo')])
    const plan = removalPlan(m('krea2-turbo'), onDisk).map((f) => f.name)
    expect(plan).toContain('krea2_turbo_fp8_scaled.safetensors')
    expect(plan).not.toContain('qwen_image_vae.safetensors')
  })
  it('Remove takes the shared files when nothing else needs them', () => {
    const onDisk = new Set(names('krea2-turbo'))
    expect(removalPlan(m('krea2-turbo'), onDisk).map((f) => f.name)).toContain('qwen_image_vae.safetensors')
  })
  it('H3 Hybrid keeps the text encoder while 10Eros is installed', () => {
    const onDisk = new Set([...names('h3-hybrid'), ...names('h3-eros')])
    const plan = removalPlan(m('h3-hybrid'), onDisk).map((f) => f.name)
    expect(plan).toEqual([m('h3-hybrid').versions[0].files[0].name])
  })
  it("Remove keeps what it is told to: Krea2's text encoder, the built-in writer", () => {
    const onDisk = new Set(names('krea2-turbo'))
    const plan = removalPlan(m('krea2-turbo'), onDisk, ['qwen3vl_4b_fp8_scaled.safetensors']).map((f) => f.name)
    expect(names('krea2-turbo')).toContain('qwen3vl_4b_fp8_scaled.safetensors')
    expect(plan).toContain('krea2_turbo_fp8_scaled.safetensors')
    expect(plan).not.toContain('qwen3vl_4b_fp8_scaled.safetensors')
  })
  it('never plans a file that is not on disk', () => {
    expect(removalPlan(m('krea2-turbo'), new Set())).toEqual([])
  })
  it("an H3 model is installed only with its OWN checkpoint (the catalog's optional flag is relative to stock H3)", () => {
    const shared = names('h3-hybrid').slice(1)
    expect(isInstalled(m('h3-hybrid'), new Set([...names('h3-eros')]))).toBe(false)
    expect(isInstalled(m('h3-hybrid'), new Set([H3_STOCK_CKPT, ...shared]))).toBe(false)
    expect(isInstalled(m('h3-eros'), new Set([H3_STOCK_CKPT, ...shared]))).toBe(false)
    expect(isInstalled(m('h3-hybrid'), new Set(names('h3-hybrid')))).toBe(true)
  })
  it('Qwen Edit is the Turbo files plus the optional head-swap LoRA; ready without it', () => {
    const edit = m('qwen21-edit')
    expect(edit.opens).toEqual({ page: 'edit', preset: 'qwen21-edit' })
    expect(starterFor('qwen21-edit')?.id).toBe('qwen21-edit')
    // the Turbo preset's optional Lenovo look LoRA (2026-10-14) rides along, then the head-swap LoRA
    expect(names('qwen21-edit', { optional: true })).toEqual(['qwen21_lenovo_ultrareal_v1.safetensors', QWEN21_BFS_LORAS.alternative])
    expect(names('qwen21-edit', { optional: false })).toEqual(
      IMAGE_PRESETS.find((p) => p.id === 'qwen21-turbo')!.files.filter((f) => !f.optional).map((f) => f.name),
    )
    expect(isInstalled(edit, new Set(names('qwen21-edit', { optional: false })))).toBe(true)
  })
  it('Qwen Edit offers from 16 GB and is never recommended', () => {
    expect(whyNot(m('qwen21-edit'), card(12))).toBe('Needs 16 GB of graphics memory — yours has 12.')
    expect(whyNot(m('qwen21-edit'), card(16))).toBeNull()
    expect(m('qwen21-edit').recommend).toBeUndefined()
  })
  it("Remove takes Qwen Edit's files although the Advanced Turbo preset shares its main file", () => {
    const onDisk = new Set(names('qwen21-edit'))
    expect(removalPlan(m('qwen21-edit'), onDisk).map((f) => f.name).sort()).toEqual(names('qwen21-edit').sort())
  })
  it('Remove keeps the Qwen encoder and VAE while the Qwen base model is on disk', () => {
    const base = IMAGE_PRESETS.find((p) => p.id === 'qwen21')!.files[0].name
    const plan = removalPlan(m('qwen21-edit'), new Set([...names('qwen21-edit'), base])).map((f) => f.name)
    expect(plan.sort()).toEqual([QWEN21_TURBO_UNET, QWEN21_BFS_LORAS.alternative].sort())
  })
  it('H3 Hybrid keeps the shared files and the realism adapter while stock H3 is on disk', () => {
    const onDisk = new Set([...names('h3-hybrid'), H3_STOCK_CKPT])
    expect(removalPlan(m('h3-hybrid'), onDisk).map((f) => f.name)).toEqual([m('h3-hybrid').versions[0].files[0].name])
  })
  it('every H3 package brings the realism adapter along, optional so it never blocks "installed"', () => {
    for (const id of ['h3-hybrid', 'h3-eros']) {
      for (const lora of [H3_REALISM_LORA, H3_MATTE_LORA]) {
        expect(m(id).versions[0].files.find((f) => f.name === lora)?.optional).toBe(true)
      }
      expect(isInstalled(m(id), new Set(names(id, { optional: false })))).toBe(true)
    }
  })
})

describe('small-card models (part 3)', () => {
  const hw = (vramGb: number): Hardware => ({ ...NO_HARDWARE, vramGb, ramGb: 32 })
  const row = (id: string) => STARTER_MODELS.find((m) => m.id === id)!

  it('offers MOSS and Klein from 8 GB and recommends one photo model on 12–16 GB', () => {
    for (const id of ['moss', 'klein', 'moss-edit', 'klein-edit']) expect(whyNot(row(id), hw(8)), id).toBeNull()
    expect(['moss', 'klein']).toContain(recommendedFor('photo', hw(12))?.id)
    expect(recommendedFor('photo', hw(16))?.id).toBe('krea2-turbo')
    expect(recommendedFor('photo', hw(8))).toBeNull()
  })

  it('MOSS Edit needs its LoRA; MOSS Image does not', () => {
    const lora = (id: string) => row(id).versions[0].files.find((f) => f.name === MOSS_EDIT_LORA)
    expect(lora('moss-edit')).toBeDefined()
    expect(lora('moss-edit')?.optional).toBeFalsy()
    expect(lora('moss')?.optional ?? true).toBe(true)
  })

  it('opens each on its own page', () => {
    expect(row('moss').opens).toEqual({ page: 'image', preset: 'moss' })
    expect(row('klein').opens).toEqual({ page: 'image', preset: 'klein' })
    expect(row('moss-edit').opens).toEqual({ page: 'edit', preset: 'moss-edit' })
    expect(row('klein-edit').opens).toEqual({ page: 'edit', preset: 'klein-edit' })
  })
})

describe('MiniMax H3 image downloads (part 4)', () => {
  const row = (id: string) => IMAGE_PRESETS.find((p) => p.id === id)
  it('H3 Image shares the H3 video text encoder and MOSS’s encoder as its expander', () => {
    const files = row('h3-image')!.files
    const te = MINIMAX_H3_ASSETS.find((a) => a.name === H3_IMAGE_TE)!
    expect(files.find((f) => f.name === H3_IMAGE_TE)).toMatchObject({ path: 'text_encoders', url: te.url })
    expect(files.find((f) => f.name === H3_IMAGE_PE)).toMatchObject({ optional: true })
    expect(files.filter((f) => !f.optional).map((f) => f.name)).toEqual([H3_IMAGE_UNET, H3_IMAGE_TE, H3_IMAGE_VAE])
  })
  it('neither is a starter model', () => {
    expect(STARTER_MODELS.some((s) => /h3-image/.test(s.id))).toBe(false)
  })
})
