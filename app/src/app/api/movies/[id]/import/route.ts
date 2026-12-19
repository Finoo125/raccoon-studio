import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/system/request-guard'
import fs from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import { assetsDir, insideFolder, loadProject } from '@/lib/movies/projects'
import { buildAsset, cutOffNotice, kindOf } from '@/lib/movies/media-asset'
import { assertEntitled } from '@/lib/addons/guard'
import { ffmpegBin } from '@/lib/movies/ffmpeg-bin'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'

const OUTPUT_DIR = process.env.COMFYUI_OUTPUT_DIR ?? ''
/** An upload is held in memory while the form is read: past this, add the file from the Gallery instead. */
const MAX_UPLOAD = 4 * 2 ** 30
const tooBig = () => NextResponse.json({ error: 'This file is too big to upload (over 4 GB). Put it in ComfyUI’s output folder and add it from the Gallery.' }, { status: 413 })


export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const refused = guard(req)
  if (refused) return refused
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const { id } = await params
  if (!loadProject(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const contentType = req.headers.get('content-type') ?? ''

  if (contentType.includes('multipart/form-data')) {
    if (Number(req.headers.get('content-length')) > MAX_UPLOAD) return tooBig()
    const fd = await req.formData()
    const file = fd.get('file')
    if (!(file instanceof File)) return NextResponse.json({ error: 'Missing file' }, { status: 400 })
    if (file.size > MAX_UPLOAD) return tooBig()
    const safeName = file.name.replace(/[^\w.\-()\s]/g, '_')
    const recorded = fd.get('record') === '1'
    if (!recorded && !kindOf(safeName)) return NextResponse.json({ error: 'Unsupported file type' }, { status: 415 })
    // Unique even for two uploads of one name in one millisecond (long-film round).
    let dest = path.join(assetsDir(id), `${Date.now()}-${randomUUID().slice(0, 8)}-${recorded ? 'upload.webm' : safeName}`)
    fs.mkdirSync(assetsDir(id), { recursive: true })
    await pipeline(Readable.fromWeb(file.stream() as Parameters<typeof Readable.fromWeb>[0]), fs.createWriteStream(dest))
    if (recorded) {
      // A recording (MediaRecorder's Opus in WebM, whose timestamps can be loose) becomes a WAV: exact length, exact sync.
      const wav = dest.replace(/upload\.webm$/, 'voice.wav')
      const made = await promisify(execFile)(ffmpegBin(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', dest, '-vn', '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', wav])
        .then(() => true, () => false)
      fs.rmSync(dest, { force: true })
      if (!made) {
        fs.rmSync(wav, { force: true })
        return NextResponse.json({ error: 'The recording could not be saved' }, { status: 500 })
      }
      dest = wav
    }
    try {
      const asset = await buildAsset(dest, recorded ? 'recorded' : 'imported')
      return NextResponse.json({ asset, notice: asset ? await cutOffNotice(asset, file.name) : undefined }, { status: 201 })
    } catch (e) {
      fs.rmSync(dest, { force: true })
      // The file as the user knows it, not the name it was stored under.
      return NextResponse.json({ error: (e instanceof Error ? e.message : String(e)).replace(path.basename(dest), file.name) }, { status: 500 })
    }
  }

  const body = (await req.json().catch(() => ({}))) as { path?: string }
  if (!body.path || !OUTPUT_DIR) return NextResponse.json({ error: 'Missing path' }, { status: 400 })
  const root = path.resolve(OUTPUT_DIR)
  // A Gallery clip by its absolute path, or (Generate Video, Edit Video) by its path inside the output folder.
  const filePath = path.resolve(root, body.path)
  if (!insideFolder(filePath, root)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  if (!fs.existsSync(filePath)) return NextResponse.json({ error: 'File not found' }, { status: 404 })
  try {
    const asset = await buildAsset(filePath, 'gallery')
    if (!asset) return NextResponse.json({ error: 'Unsupported file type' }, { status: 415 })
    return NextResponse.json({ asset, notice: await cutOffNotice(asset, asset.filename) }, { status: 201 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
