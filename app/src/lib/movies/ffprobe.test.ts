import { describe, it, expect } from 'vitest'
import { displaySize, parseProbe } from './ffprobe'

describe('parseProbe', () => {
  const portrait = {
    format: { duration: '5.200000' },
    streams: [
      { codec_type: 'video', width: 1920, height: 1080, duration: '5.166667', side_data_list: [{ side_data_type: 'Display Matrix', rotation: -90 }] },
      { codec_type: 'audio', duration: '5.200000' },
    ],
  }
  it('reads the display rotation off the Display Matrix', () => {
    expect(parseProbe(portrait).rotation).toBe(-90)
  })
  it('reads the legacy rotate tag too', () => {
    expect(parseProbe({ streams: [{ codec_type: 'video', width: 1920, height: 1080, tags: { rotate: '90' } }] }).rotation).toBe(90)
  })
  it("keeps the video stream's own duration beside the container's", () => {
    const p = parseProbe(portrait)
    expect(p.durationSec).toBeCloseTo(5.2, 6)        // container: audio overhang included
    expect(p.videoDurationSec).toBeCloseTo(5.166667, 6)
  })
  it('reports no rotation and the container duration when the stream has neither', () => {
    const p = parseProbe({ format: { duration: '4' }, streams: [{ codec_type: 'video', width: 10, height: 20 }] })
    expect(p.rotation).toBe(0)
    expect(p.videoDurationSec).toBe(4)
  })
})

describe('frame rate', () => {
  it("reads the video stream's average frame rate, none when ffprobe has none", () => {
    expect(parseProbe({ streams: [{ codec_type: 'video', avg_frame_rate: '30000/1001' }] }).fps).toBeCloseTo(29.97, 2)
    expect(parseProbe({ streams: [{ codec_type: 'video', avg_frame_rate: '0/0' }] }).fps).toBeUndefined()
  })
})

describe('probing a file once (part 6)', () => {
  it('probeMedia probes a file once until it changes', async () => {
    const { probeMedia } = await import('./ffprobe')
    const fs = (await import('fs')).default
    const os = (await import('os')).default
    const path = (await import('path')).default
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'probe-')), 'a.mp4')
    fs.writeFileSync(file, 'x')
    let runs = 0
    const exec = async () => { runs++; return { stdout: JSON.stringify({ format: { duration: '4' }, streams: [{ codec_type: 'video', width: 8, height: 8 }] }) } }
    expect((await probeMedia(file, exec)).durationSec).toBe(4)
    await probeMedia(file, exec)
    expect(runs).toBe(1)
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000)) // rendered again under its name
    await probeMedia(file, exec)
    expect(runs).toBe(2)
  })
})

describe('a probe that fails (B-47)', () => {
  const failing = (stderr: string) => async () => { throw Object.assign(new Error(`Command failed: ffprobe -v error C:\\me\\input\\a.mp4\n${stderr}`), { stderr }) }

  it("names a clip ComfyUI serves by its file name, not its URL", async () => {
    const { probeMedia } = await import('./ffprobe')
    const url = 'http://127.0.0.1:8188/view?filename=my+clip.mp4&subfolder=&type=input'
    await expect(probeMedia(url, failing(`${url}: Invalid data found when processing input`))).rejects.toThrow(new Error('my clip.mp4 is not a video this studio can read'))
  })

  it("keeps another failure's reason, without the command line and the path", async () => {
    const { probeMedia } = await import('./ffprobe')
    await expect(probeMedia('C:/me/input/a.mp4', failing('C:/me/input/a.mp4: Permission denied\r\n'))).rejects.toThrow(new Error('a.mp4 could not be read: Permission denied'))
  })
})

describe('a picture turned by its EXIF orientation (part 7)', () => {
  it("takes the first frame's rotation when the stream has none (ffmpeg puts EXIF orientation there)", () => {
    const p = parseProbe({ streams: [{ codec_type: 'video', width: 544, height: 800 }], frames: [{ side_data_list: [{ rotation: -90 }] }] })
    expect(p.rotation).toBe(-90)
    expect(displaySize(p)).toEqual({ width: 800, height: 544 })
  })

  it('probeMedia reads the first frame of a picture, never of a clip', async () => {
    const { probeMedia } = await import('./ffprobe')
    const calls: string[][] = []
    const exec = async (_bin: string, args: string[]) => { calls.push(args); return { stdout: '{"streams":[]}' } }
    await probeMedia('/nowhere/phone.jpg', exec)
    await probeMedia('/nowhere/clip.mp4', exec)
    expect(calls[0]).toEqual(expect.arrayContaining(['-show_frames', '-read_intervals', '%+#1']))
    expect(calls[1]).not.toContain('-show_frames')
  })
})
