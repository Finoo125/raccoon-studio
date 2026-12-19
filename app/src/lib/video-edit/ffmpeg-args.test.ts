import { describe, expect, test } from 'vitest'
import type { RenderPlan, PlanGrade, PlanVideo, PlanAudio } from './plan'
import { buildExportArgs, buildFrameArgs, buildLoudnessArgs, commandLineProblem, filterPath, relativeInputs, retimeExpr, retimePieces, XFADE_NAME, type ExportOptions } from './ffmpeg-args'
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { defaultGrade } from './grade'
import { DEFAULT_TITLE } from './title'
import { NO_SPATIAL, vignetteKey, type Spatial } from './spatial'

const MP4: ExportOptions = { format: 'mp4', quality: 72, encoder: 'libx264' }

const v = (i: number, startFrame: number, extra: Partial<PlanVideo> = {}): PlanVideo => ({
  clipId: `c${i}`, assetPath: `/o/c${i}.mp4`, kind: 'video', name: `C${i}`, startFrame, frames: 96, srcInSec: 0,
  srcWidth: 800, srcHeight: 544, frame: 'fit', ...extra,
})
const a = (i: number, startFrame: number, extra: Partial<PlanAudio> = {}): PlanAudio => ({
  clipId: `c${i}`, assetPath: `/o/c${i}.mp4`, startFrame, frames: 96, srcInSec: 0, volume: 1, fadeInSec: 0, fadeOutSec: 0,
  crossfadeInFrames: 0, role: 'clip', line: [], pictureId: `c${i}`, ...extra,
})
const plan = (video: PlanVideo[], audio: PlanAudio[], extra: Partial<RenderPlan> = {}): RenderPlan => ({
  width: 1280, height: 720, fps: 24, video, audio, missing: [], pending: [], sound: { loudnessLufs: null, denoise: false },
  durationFrames: Math.max(...video.map((x) => x.startFrame + x.frames), ...audio.map((x) => x.startFrame + x.frames)),
  ...extra,
})
const graph = (args: string[]) => args[args.indexOf('-filter_complex') + 1]
const xfadePair = plan(
  [v(0, 0), v(1, 84, { transitionIn: { kind: 'fade', frames: 12 } })],
  [a(0, 0), a(1, 84, { crossfadeInFrames: 12 })],
)

describe('buildExportArgs', () => {
  test('args normalise every clip before xfade', () => {
    const g = graph(buildExportArgs(plan([v(0, 0), v(1, 96, { frame: 'fill', srcWidth: 832, srcHeight: 1216 })], []), MP4, '/x/out.mp4').args)
    const chains = g.split(';').filter((s) => /\[\d+:v\]/.test(s))
    expect(chains).toHaveLength(2)
    for (const c of chains) {
      for (const part of ['fps=24', 'setsar=1', 'format=yuv420p', 'settb=1/24', 'trim=end_frame=96']) expect(c).toContain(part)
    }
    expect(chains[0]).toContain('force_original_aspect_ratio=decrease')
    expect(chains[0]).toContain('pad=1280:720')
    expect(chains[1]).toContain('force_original_aspect_ratio=increase')
    expect(chains[1]).toContain('crop=1280:720')
  })

  test('every source starts with bt709 setparams', () => {
    const g = graph(buildExportArgs(plan([v(0, 0)], [a(0, 0)]), MP4, '/x/out.mp4').args)
    const chain = g.split(';').find((s) => s.startsWith('[0:v]'))!
    expect(chain.indexOf('setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709')).toBeLessThan(chain.indexOf('fps='))
  })

  test('a fade uses xfade with offset in seconds of the frame grid', () => {
    expect(graph(buildExportArgs(xfadePair, MP4, '/x/o.mp4').args)).toContain('xfade=transition=fade:duration=0.5:offset=3.5')
  })

  test('chained transitions accumulate offsets', () => {
    const p = plan([v(0, 0), v(1, 84, { transitionIn: { kind: 'fade', frames: 12 } }), v(2, 168, { transitionIn: { kind: 'wipeleft', frames: 24 } })], [])
    expect(graph(buildExportArgs(p, MP4, '/x/o.mp4').args)).toContain('xfade=transition=wipeleft:duration=1:offset=7')
  })

  test('a plain cut is a concat', () => {
    expect(graph(buildExportArgs(plan([v(0, 0), v(1, 96)], []), MP4, '/x/o.mp4').args)).toContain('concat=n=2:v=1:a=0')
  })

  test('a cut keeps the one-frame timebase, so a later transition can join it', () => {
    // concat always outputs µs; xfade then refuses "main timebase (1/1000000) do not match ... (1/24)" (review C1).
    const p = plan([v(0, 0), v(1, 96), v(2, 180, { transitionIn: { kind: 'fade', frames: 12 } })], [])
    expect(graph(buildExportArgs(p, MP4, '/x/o.mp4').args)).toContain('concat=n=2:v=1:a=0,settb=1/24[j1]')
  })

  test('the same transition crossfades the clip sound', () => {
    const g = graph(buildExportArgs(xfadePair, MP4, '/x/o.mp4').args)
    const s0 = g.split(';').find((s) => s.startsWith('[2:a]'))!
    const s1 = g.split(';').find((s) => s.startsWith('[3:a]'))!
    expect(s0).toContain('afade=t=out:st=3.5:d=0.5')
    expect(s1).toContain('afade=t=in:st=0:d=0.5')
    expect(s1).toContain('adelay=delays=3500:all=1')
  })

  test('silent clip gets anullsrc', () => {
    const g = graph(buildExportArgs(plan([v(0, 0, { kind: 'image' })], []), MP4, '/x/o.mp4').args)
    expect(g).toContain('anullsrc=r=48000:cl=stereo')
    expect(g).toContain('atrim=0:4')
  })

  test('amix has normalize=0', () => {
    expect(graph(buildExportArgs(xfadePair, MP4, '/x/o.mp4').args)).toMatch(/amix=inputs=3:[^;]*normalize=0/)
  })

  test('fades and volume become afade and volume filters', () => {
    const g = graph(buildExportArgs(plan([v(0, 0)], [a(0, 0, { volume: 0.5, fadeInSec: 1, fadeOutSec: 1.5 })]), MP4, '/x/o.mp4').args)
    expect(g).toContain('volume=0.5')
    expect(g).toContain('afade=t=in:st=0:d=1')
    expect(g).toContain('afade=t=out:st=2.5:d=1.5')
  })

  test('pictures loop for their length', () => {
    const args = buildExportArgs(plan([v(0, 0, { kind: 'image', assetPath: '/o/p.png' })], []), MP4, '/x/o.mp4').args
    const i = args.indexOf('/o/p.png')
    expect(args.slice(i - 7, i)).toEqual(['-loop', '1', '-framerate', '24', '-t', '4', '-i'])
  })

  test('mp4 output is tagged bt709 and faststart', () => {
    const args = buildExportArgs(xfadePair, MP4, '/x/o.mp4').args
    for (const [k, val] of [['-colorspace', 'bt709'], ['-color_primaries', 'bt709'], ['-color_trc', 'bt709'], ['-movflags', '+faststart'], ['-c:v', 'libx264'], ['-c:a', 'aac'], ['-t', '7.5']]) {
      expect(args[args.indexOf(k) + 1]).toBe(val)
    }
    expect(args.at(-1)).toBe('/x/o.mp4')
  })

  test('nvenc uses -c:v h264_nvenc with -cq', () => {
    const args = buildExportArgs(xfadePair, { ...MP4, encoder: 'h264_nvenc' }, '/x/o.mp4').args
    expect(args[args.indexOf('-c:v') + 1]).toBe('h264_nvenc')
    expect(args).toContain('-cq')
  })

  test('gif uses palettegen/paletteuse at 12 fps and 480 px wide', () => {
    const args = buildExportArgs(xfadePair, { ...MP4, format: 'gif' }, '/x/o.gif').args
    expect(graph(args)).toContain('fps=12,scale=480:-2')
    expect(graph(args)).toContain('palettegen')
    expect(graph(args)).toContain('paletteuse')
    expect(args).toContain('-an')
  })

  test('prores uses prores_ks profile 3 and pcm audio', () => {
    const args = buildExportArgs(xfadePair, { ...MP4, format: 'prores' }, '/x/o.mov').args
    expect(args[args.indexOf('-c:v') + 1]).toBe('prores_ks')
    expect(args[args.indexOf('-profile:v') + 1]).toBe('3')
    expect(args[args.indexOf('-c:a') + 1]).toBe('pcm_s16le')
  })

  test('webm uses libvpx-vp9 and libopus', () => {
    const args = buildExportArgs(xfadePair, { ...MP4, format: 'webm' }, '/x/o.webm').args
    expect(args[args.indexOf('-c:v') + 1]).toBe('libvpx-vp9')
    expect(args[args.indexOf('-c:a') + 1]).toBe('libopus')
  })

  test('a plan with missing clips throws naming them', () => {
    expect(() => buildExportArgs(plan([v(0, 0)], [], { missing: ['Knight', 'Gym'] }), MP4, '/x/o.mp4')).toThrow('These clips are missing: Knight, Gym')
  })

  test('an empty timeline throws', () => {
    expect(() => buildExportArgs(plan([], [], { durationFrames: 0 }), MP4, '/x/o.mp4')).toThrow(/empty/)
  })

  test('every transition kind maps to its xfade name', () => {
    expect(Object.values(XFADE_NAME)).toEqual(['fade', 'fadeblack', 'fadewhite', 'wipeleft', 'slideleft', 'zoomin', 'circleopen', 'hblur'])
  })
})

describe('graded clips (part 2)', () => {
  const pg = (tableKey: string, tableSize: 33 | 256, spatial: Partial<Spatial> = {}): PlanGrade => ({ tableKey, tableSize, grade: defaultGrade(), box: { w: 1058, h: 720 }, ...NO_SPATIAL, ...spatial })
  const chainOf = (args: string[], input: number) => graph(args).split(';').find((c) => c.startsWith(`[${input}:v]`))!
  const CUBE = { kind: 'cube' as const, path: 'C:/cache/grades/k1.cube' }

  test('a graded clip gets lut3d between its scale and its pad', () => {
    const args = buildExportArgs(plan([v(0, 0, { grade: pg('k1', 33) })], []), { ...MP4, tables: { k1: CUBE } }, '/x/o.mp4').args
    const c = chainOf(args, 0)
    expect(c).toContain("lut3d=file='C\\:/cache/grades/k1.cube':interp=trilinear")
    expect(c.indexOf('force_original_aspect_ratio')).toBeLessThan(c.indexOf('lut3d'))
    expect(c.indexOf('lut3d')).toBeLessThan(c.indexOf('pad='))
    const accurate = 'flags=accurate_rnd+full_chroma_int+full_chroma_inp'
    expect(c).toContain(`scale=in_color_matrix=bt709:${accurate},format=gbrp,lut3d`)
    expect(c).toContain(`scale=out_color_matrix=bt709:out_range=tv:${accurate},format=yuv420p,pad=`)
  })

  test('a 256 table is a haldclut on an extra input after the sound inputs', () => {
    const args = buildExportArgs(plan([v(0, 0, { grade: pg('k2', 256) })], [a(0, 0)]), { ...MP4, tables: { k2: { kind: 'hald', path: '/c/k2.png' } } }, '/x/o.mp4').args
    expect(args.filter((x) => x === '-i')).toHaveLength(3)
    expect(args[args.lastIndexOf('-i') + 1]).toBe('/c/k2.png')
    expect(graph(args)).toContain('format=rgb24[v0g];[v0g][2:v]haldclut=interp=trilinear') // planar RGB breaks haldclut
  })

  test("each clip's chain carries its own table", () => {
    const p = plan([v(0, 0, { grade: pg('k1', 33) }), v(1, 96, { grade: pg('k3', 33) })], [])
    const args = buildExportArgs(p, { ...MP4, tables: { k1: CUBE, k3: { kind: 'cube', path: '/c/k3.cube' } } }, '/x/o.mp4').args
    expect(chainOf(args, 0)).toContain('k1.cube')
    expect(chainOf(args, 1)).toContain('k3.cube')
  })

  test("an ungraded clip's chain is unchanged", () => {
    const args = buildExportArgs(plan([v(0, 0)], []), { ...MP4, tables: { k1: CUBE } }, '/x/o.mp4').args
    expect(chainOf(args, 0)).toBe('[0:v]trim=start=0:end=4,setpts=PTS-STARTPTS,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709,'
      + 'fps=24,scale=1280:720:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,'
      + 'setsar=1,format=yuv420p,tpad=stop_mode=clone:stop=-1,trim=end_frame=96,setpts=PTS-STARTPTS,settb=1/24[v0]')
  })

  test('a clip shorter than its length is padded to it', () => {
    // A file a few frames short of what its probe said is held on its last frame, however many frames it lacks.
    const args = buildExportArgs(plan([v(0, 0)], []), MP4, '/x/o.mp4').args
    expect(chainOf(args, 0)).toContain('tpad=stop_mode=clone:stop=-1,trim=end_frame=96')
  })

  test('a grade that changes no colour adds no table', () => {
    const args = buildExportArgs(plan([v(0, 0, { grade: pg('', 33) })], []), MP4, '/x/o.mp4').args
    expect(chainOf(args, 0)).not.toContain('lut3d')
  })

  test('presence runs before the table, sharpening after it, grain after the conversion back', () => {
    const g = pg('k1', 33, { texture: { r: 2, a: 0.36 }, clarity: { r: 6, a: 0.4 }, sharpen: { r: 1, a: 0.9 }, vignette: 0.3, grain: 0.2 })
    const args = buildExportArgs(plan([v(0, 0, { grade: g })], []), { ...MP4, tables: { k1: CUBE }, masks: { [vignetteKey(g.box, 0.3)]: '/c/vig.png' } }, '/x/o.mp4').args
    const gr = graph(args)
    const order = ['avgblur=sizeX=2:sizeY=2', "lut2=c0='clip(x+(x-y)*0.36+0.5,0,255)'", 'avgblur=sizeX=6:sizeY=6', 'lut3d=',
      "lut2=c0='clip(x*y/255+0.5,0,255)'", 'avgblur=sizeX=1:sizeY=1', 'out_color_matrix=bt709', 'noise=c0s=8:c0f=t+u', 'pad=']
    const at = order.map((s) => gr.indexOf(s))
    expect(at.every((i) => i >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(args[args.lastIndexOf('-i') + 1]).toBe('/c/vig.png')
  })

  test('a brightening vignette divides by its mask', () => {
    const g = pg('k1', 33, { vignette: -0.3 })
    const gr = graph(buildExportArgs(plan([v(0, 0, { grade: g })], []), { ...MP4, tables: { k1: CUBE }, masks: { [vignetteKey(g.box, -0.3)]: '/c/v.png' } }, '/x/o.mp4').args)
    expect(gr).toContain("lut2=c0='clip(x*255/max(y,1)+0.5,0,255)'")
  })

  test('texture alone runs without a table', () => {
    const gr = graph(buildExportArgs(plan([v(0, 0, { grade: pg('', 33, { texture: { r: 2, a: 0.36 } }) })], []), MP4, '/x/o.mp4').args)
    expect(gr).toContain('avgblur=sizeX=2:sizeY=2')
    expect(gr).not.toContain('lut3d')
  })

  test('an all-zero spatial grade adds no avgblur, lut2 or noise', () => {
    const gr = graph(buildExportArgs(plan([v(0, 0, { grade: pg('k1', 33) })], []), { ...MP4, tables: { k1: CUBE } }, '/x/o.mp4').args)
    for (const f of ['avgblur', 'lut2', 'noise=']) expect(gr).not.toContain(f)
  })

  test('grain alone needs no RGB stage', () => {
    const gr = graph(buildExportArgs(plan([v(0, 0, { grade: pg('', 33, { grain: 1 }) })], []), MP4, '/x/o.mp4').args)
    expect(gr).toContain('noise=c0s=42:c0f=t+u')
    expect(gr).not.toContain('gbrp')
  })

  test('a graded clip without its table is refused', () => {
    expect(() => buildExportArgs(plan([v(0, 0, { grade: pg('k9', 33) })], []), MP4, '/x/o.mp4')).toThrow('The colour of "C0" is not ready')
  })
})

describe('buildFrameArgs (Check this frame)', () => {
  test('a frame in a plain clip renders just that clip from its source time, as a PNG', () => {
    const args = buildFrameArgs(plan([v(0, 0), v(1, 96)], []), 30, {}, '/x/f.png')
    expect(args.filter((x) => x === '-i')).toHaveLength(1)
    // An input seek, so a frame late in a long clip does not decode the file from its start.
    expect(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 3)).toEqual(['-ss', '1.25', '-i'])
    const g = graph(args)
    expect(g).toContain('trim=start=0:end=0.041667')
    expect(g).toContain('select=eq(n\\,0)')
    expect(args.slice(-5)).toEqual(['-frames:v', '1', '-update', '1', '/x/f.png'])
    expect(args).toContain('-an')
  })

  test('a mid-fade frame renders the whole fade and picks its frame', () => {
    const args = buildFrameArgs(xfadePair, 90, {}, '/x/f.png')
    const g = graph(args)
    expect(g).toContain('xfade=transition=fade:duration=0.5:offset=0')
    expect(g).toContain('select=eq(n\\,6)')
  })
})

describe.skipIf(spawnSync('ffmpeg', ['-version']).status !== 0)('filterPath (real ffmpeg)', () => {
  test('a colour table under a folder with an apostrophe, brackets, a comma and a semicolon still loads', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "O'Brien [x], y;z "))
    const cube = path.join(dir, 'id.cube')
    fs.writeFileSync(cube, 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n')
    const r = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=16x16:d=0.04',
      '-filter_complex', `[0:v]lut3d=file=${filterPath(cube)}:interp=trilinear[o]`, '-map', '[o]', '-frames:v', '1', '-f', 'null', '-'])
    fs.rmSync(dir, { recursive: true, force: true })
    expect(String(r.stderr)).toBe('')
    expect(r.status).toBe(0)
  })
})

describe('sound (part 3)', () => {
  const LINE = [{ t: 0, gain: 1 }, { t: 1, gain: 0.25 }, { t: 4, gain: 0.25 }]
  const STATS = { input_i: -23.38, input_tp: -4.44, input_lra: 2.9, input_thresh: -33.49, target_offset: -0.03 }
  const chainOf = (g: string, input: number) => g.split(';').find((s) => s.startsWith(`[${input}:a]`))!

  test('a volume line becomes a per-frame volume expression on 10 ms frames', () => {
    const c = chainOf(graph(buildExportArgs(plan([v(0, 0)], [a(0, 0, { line: LINE })]), MP4, '/x/o.mp4').args), 1)
    expect(c).toContain("asetnsamples=n=480:p=0,volume=volume='")
    expect(c).toContain(':eval=frame')
    expect(c).not.toContain('volume=1,')
  })

  test('a flat sound keeps its constant volume', () => {
    expect(chainOf(graph(buildExportArgs(plan([v(0, 0)], [a(0, 0, { volume: 0.5 })]), MP4, '/x/o.mp4').args), 1))
      .toBe('[1:a]atrim=start=0:end=4,asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo,volume=0.5,adelay=delays=0:all=1[a0]')
  })

  test('every sound is made 48 kHz stereo first', () => {
    const p = plan([v(0, 0)], [a(0, 0), a(1, 0, { role: 'music', pictureId: undefined }), a(2, 24, { role: 'voice', pictureId: undefined })])
    const g = graph(buildExportArgs(p, MP4, '/x/o.mp4').args)
    for (const i of [1, 2, 3]) expect(chainOf(g, i)).toMatch(/^\[\d:a\]atrim=[^,]+,asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo,/)
  })

  test('remove hiss and hum filters every sound but music', () => {
    const p = plan([v(0, 0)], [a(0, 0), a(1, 0, { role: 'music', pictureId: undefined }), a(2, 24, { role: 'voice', pictureId: undefined })],
      { sound: { loudnessLufs: null, denoise: true } })
    const g = graph(buildExportArgs(p, MP4, '/x/o.mp4').args)
    expect(g.match(/afftdn=nr=12:nf=-35/g)).toHaveLength(2)
    expect(chainOf(g, 2)).not.toContain('afftdn')
  })

  test('the export graph refuses a stand-in sound (part 7: the export waits for the made one)', () => {
    const p = plan([v(0, 0)], [a(0, 0, { rate: 2, standIn: true })])
    expect(() => buildExportArgs(p, MP4, '/x/o.mp4')).toThrow(/stand-in/)
  })

  test('Remove hiss and hum takes its delay back', () => {
    // afftdn answers 25 ms late (1200 samples at 48 kHz, Results): pad the end, filter, cut the start.
    const p = plan([v(0, 0)], [a(0, 0)], { sound: { loudnessLufs: null, denoise: true } })
    expect(graph(buildExportArgs(p, MP4, '/x/o.mp4').args)).toContain('apad=pad_dur=0.025,afftdn=nr=12:nf=-35,atrim=start=0.025,asetpts=PTS-STARTPTS')
  })

  test('even loudness runs loudnorm after the mix, linear, with the measured values', () => {
    const g = graph(buildExportArgs(plan([v(0, 0)], [a(0, 0)]), { ...MP4, loudness: { target: -14, stats: STATS } }, '/x/o.mp4').args)
    const mix = g.split(';').find((s) => s.includes('amix='))!
    expect(mix).toContain('normalize=0')
    expect(mix).toContain('loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=-23.38:measured_TP=-4.44:measured_LRA=2.9:measured_thresh=-33.49:offset=-0.03:linear=true:print_format=json,aresample=48000[aout]')
  })

  test('no stats, no loudnorm', () => {
    expect(graph(buildExportArgs(plan([v(0, 0)], [a(0, 0)], { sound: { loudnessLufs: -14, denoise: false } }), MP4, '/x/o.mp4').args)).not.toContain('loudnorm')
  })

  test('the loudness pass reads only the sounds', () => {
    const p = plan([v(0, 0), v(1, 96)], [a(0, 0), a(1, 96, { assetPath: '/o/song.mp3', role: 'music', pictureId: undefined })], { sound: { loudnessLufs: -16, denoise: false } })
    const args = buildLoudnessArgs(p)!
    expect(args.filter((_x, i) => args[i - 1] === '-i')).toEqual(['/o/c0.mp4', '/o/song.mp3'])
    expect(graph(args)).toContain('[0:a]atrim')
    expect(graph(args)).toContain('loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json[aout]')
    expect(args.slice(-3)).toEqual(['-f', 'null', '-'])
    expect(buildLoudnessArgs(plan([v(0, 0)], [], { sound: { loudnessLufs: -16, denoise: false } }))).toBeNull()
  })

  test('a music-only timeline exports over black', () => {
    const p = plan([], [a(0, 0, { role: 'music', pictureId: undefined, assetPath: '/o/song.mp3' })])
    const { args } = buildExportArgs(p, MP4, '/x/o.mp4')
    expect(graph(args)).toContain('color=c=black:s=1280x720:r=24:d=4')
    expect(args.filter((_x, i) => args[i - 1] === '-i')).toEqual(['/o/song.mp3'])
    expect(graph(args)).toContain('[0:a]atrim')
  })

  test('an empty timeline is still refused', () => {
    expect(() => buildExportArgs(plan([], [], { durationFrames: 0 }), MP4, '/x/o.mp4')).toThrow('The timeline is empty')
  })
})

describe('speed in the export (part 4)', () => {

  test('a clip that is not retimed builds the same graph as before', () => {
    const g = graph(buildExportArgs(plan([v(0, 0)], []), MP4, '/out.mp4').args)
    expect(g.split(';')[0]).toBe('[0:v]trim=start=0:end=4,setpts=PTS-STARTPTS,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709,'
      + 'fps=24,scale=1280:720:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,setsar=1,'
      + 'format=yuv420p,tpad=stop_mode=clone:stop=-1,trim=end_frame=96,setpts=PTS-STARTPTS,settb=1/24[v0]')
  })

  test('a 2x clip trims and retimes on one time line', () => {
    const g = graph(buildExportArgs(plan([v(0, 0, { frames: 48, segments: [{ startFrame: 0, frames: 48, fileSec: 1, rate: 2 }] })], []), MP4, '/out.mp4').args)
    expect(g).toContain("[0:v]trim=start=0:end=6,settb=1/1000000,setpts='(0+(T-1)/2)/TB+50',fps=24:start_time=0,setparams=")
  })

  test('a freeze is a jump in the time line, never a split', () => {
    const segs = [{ startFrame: 0, frames: 48, fileSec: 0, rate: 1 }, { startFrame: 48, frames: 48, fileSec: 2, rate: 0 }, { startFrame: 96, frames: 96, fileSec: 2, rate: 1 }]
    const g = graph(buildExportArgs(plan([v(0, 0, { frames: 192, segments: segs })], []), MP4, '/out.mp4').args)
    expect(g).toContain("setpts='(0+(min(T,2.001)-0)/1+2*gt(T,2.001)+(max(T,2.001)-2.001)/1)/TB+50'")
    expect(g).not.toMatch(/split|concat|loop=/)
  })

  test('a freeze at the end pushes later frames past the clip', () => {
    const pieces = retimePieces([{ startFrame: 0, frames: 24, fileSec: 0, rate: 1 }, { startFrame: 24, frames: 24, fileSec: 1, rate: 0 }], 24)
    expect(pieces).toEqual([{ from: -Infinity, fileSec: 0, rate: 1, at: 0 }, { from: 1.001, fileSec: 1, rate: 1, at: 2 }])
  })

  test('a freeze first shows its frame from the first output frame', () => {
    const pieces = retimePieces([{ startFrame: 0, frames: 24, fileSec: 1, rate: 0 }, { startFrame: 24, frames: 24, fileSec: 1, rate: 1 }], 24)
    expect(pieces).toEqual([{ from: -Infinity, fileSec: 1, rate: 1, at: 0 }, { from: 1.001, fileSec: 1, rate: 1, at: 1 }])
  })

  test('a curve adds one slope per segment and no jump where the segments meet', () => {
    const segs = Array.from({ length: 5 }, (_, i) => ({ startFrame: i * 6, frames: 6, fileSec: i * 0.4, rate: 1.6 }))
    const e = retimeExpr(retimePieces(segs, 24))
    expect(e.match(/clip\(/g)).toHaveLength(3)
    expect(e).not.toContain('gt(')
  })

  test('a clip read backwards from its source is refused', () => {
    const p = plan([v(0, 0, { dir: -1, segments: [{ startFrame: 0, frames: 96, fileSec: 4, rate: 1 }] })], [])
    expect(() => buildExportArgs(p, MP4, '/out.mp4')).toThrow(/backwards/)
  })
})

describe('framing in the export (part 4)', () => {
  const g1 = (extra: Partial<PlanVideo>) => graph(buildExportArgs(plan([v(0, 0, extra)], []), MP4, '/out.mp4').args).split(';')[0]

  test('a turned, mirrored clip transposes then flips', () => {
    expect(g1({ view: { turn: 1, mirror: true } })).toContain('setpts=PTS-STARTPTS,transpose=1,hflip,setparams=')
    expect(g1({ view: { turn: 2, mirror: false } })).toContain('transpose=1,transpose=1,setparams=')
    expect(g1({ view: { turn: 3, mirror: false } })).toContain('transpose=2,setparams=')
  })

  test('a hand crop crops then scales, with no bars', () => {
    const g = g1({ frame: 'crop', cropPx: { x: 480, y: 270, w: 960, h: 540 } })
    expect(g).toContain('crop=960:540:480:270,scale=1280:720,setsar=1')
    expect(g).not.toContain(':black')
  })

  test('a followed fill crops by an expression in n', () => {
    const g = g1({ frame: 'fill', follow: { axis: 'x', line: [{ t: 0, gain: 10 }, { t: 4, gain: 50 }] } })
    expect(g).toContain("scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720:x='")
    expect(g).toMatch(/x='[^']*n[^']*'/)
  })

  test('a fill without a face path is the centred crop as before', () => {
    expect(g1({ frame: 'fill' })).toContain('scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,setsar=1')
  })
})

describe('titles in the export', () => {
  const T = { clipId: 'T', spec: DEFAULT_TITLE, startFrame: 24, frames: 72, fadeInFrames: 12, fadeOutFrames: 12 }
  const titled = plan([v(0, 0)], [], { titles: [T] })
  const files = { T: { path: '/tmp/t/T.png', x: 128, y: 560 } }

  test('a title is its PNG, looped for its length, faded and overlaid where it sits', () => {
    const { args } = buildExportArgs(titled, { ...MP4, titles: files }, '/o/x.mp4')
    const k = args.indexOf('/tmp/t/T.png')
    expect(args.slice(k - 7, k + 1)).toEqual(['-loop', '1', '-framerate', '24', '-t', '3', '-i', '/tmp/t/T.png'])
    const g = graph(args)
    expect(g).toContain(':v]format=rgba,fade=t=in:st=0:d=0.5:alpha=1,fade=t=out:st=2.5:d=0.5:alpha=1,settb=1/24,setpts=PTS-STARTPTS+24[t0]')
    expect(g).toContain("[t0]overlay=x=128:y=560:eof_action=pass:enable='between(n,24,95)'")
  })

  test('a title without its PNG, or no titles, changes nothing', () => {
    const plain = buildExportArgs(plan([v(0, 0)], []), MP4, '/o/x.mp4').args
    expect(buildExportArgs(titled, MP4, '/o/x.mp4').args).toEqual(plain)
  })

  test('Check this frame overlays the title too', () => {
    const args = buildFrameArgs(titled, 40, { titles: files }, '/tmp/f.png')
    expect(graph(args)).toContain('overlay=x=128:y=560')
  })
})

describe('finishing in the ffmpeg pass (part 5)', () => {
  test('Sharpen and Film grain run on the finished picture, after the titles', () => {
    const args = buildExportArgs(plan([v(0, 0)], []), { ...MP4, finish: { sharpen: true, grain: true } }, '/o/x.mp4').args
    const g = graph(args)
    expect(args[args.indexOf('-map') + 1]).toBe('[fin]')
    const fin = g.slice(g.lastIndexOf(';[v0]') >= 0 ? g.lastIndexOf(';[v0]') : 0)
    expect(fin).toContain('avgblur=sizeX=1:sizeY=1')
    expect(fin).toContain('lut2=c0=\'clip(x+(x-y)*0.45+0.5,0,255)\'')
    expect(g).toMatch(/noise=c0s=\d+:c0f=t\+u\[fin\]/)
  })
  test('no finishing: the same graph as before', () => {
    expect(buildExportArgs(plan([v(0, 0)], []), { ...MP4, finish: { sharpen: false, grain: false } }, '/o/x.mp4').args)
      .toEqual(buildExportArgs(plan([v(0, 0)], []), MP4, '/o/x.mp4').args)
  })
})

describe('the command line (long-film round, item 8)', () => {
  test('relativeInputs shortens inputs inside the folder and leaves the rest and the output alone', () => {
    const root = path.join(os.tmpdir(), 'movies')
    const inside = path.join(root, 'p1', 'assets', 'take.mp4')
    const outside = path.join(os.tmpdir(), 'elsewhere', 'b.mp4')
    const out = path.join(root, 'p1', 'out.mp4')
    expect(relativeInputs(['-y', '-i', inside, '-i', outside, '-map', '0:v', out], root))
      .toEqual(['-y', '-i', path.join('p1', 'assets', 'take.mp4'), '-i', outside, '-map', '0:v', out])
  })

  test('commandLineProblem names the clip count once the line passes the limit', () => {
    const args = (n: number) => Array.from({ length: n }, () => ['-i', 'x'.repeat(200)]).flat()
    expect(commandLineProblem('ffmpeg', args(100), 100)).toBeNull()
    expect(commandLineProblem('ffmpeg', args(200), 200)).toBe('This film has too many clips for one export on Windows (200 clips). Export it in two parts.')
  })
})
