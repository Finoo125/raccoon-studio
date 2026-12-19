import fs from 'fs'
import path from 'path'
import { Readable } from 'stream'

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.m4v': 'video/mp4',
}

const json = (error: string, status: number) => Response.json({ error }, { status })

/**
 * A clip read straight from disk, with HTTP Range so a <video> can seek.
 *
 * Why not ComfyUI's `/view`: on Windows it sends files with TransmitFile, and a
 * desktop Windows runs only TWO of those at a time. A player that has buffered
 * enough stops reading, its send never finishes, and with two such clips open
 * (Before and After, or two versions) every other `/view` request, pictures
 * included, waits for as long as they stay open (found 2026-11-28: the status
 * line arrives, the body never does). Node's own streams have no such limit.
 *
 * Server-only. `root` is a folder the caller owns (ComfyUI's output or input);
 * anything outside it, or not a clip, is refused.
 */
export function serveVideoFile(root: string, subfolder: string, filename: string, range: string | null): Response {
  const base = path.resolve(root)
  const filePath = path.resolve(base, subfolder, filename)
  if (filePath !== base && !filePath.startsWith(base + path.sep)) return json('Forbidden', 403)
  const mime = MIME[path.extname(filePath).toLowerCase()]
  let stat: fs.Stats
  try {
    stat = fs.statSync(filePath)
    if (!mime || !stat.isFile()) throw new Error()
  } catch {
    return json('Not found', 404)
  }

  // A Range this cannot read ("bytes=-", another unit) is ignored: the whole file, as HTTP allows.
  const m = range ? /bytes=(\d*)-(\d*)/.exec(range) : null
  if (m && (m[1] || m[2])) {
    const size = stat.size
    // `bytes=-N` is the LAST N bytes; past the end, or any range of an empty file, is unsatisfiable.
    const start = m[1] ? parseInt(m[1], 10) : Math.max(size - parseInt(m[2], 10), 0)
    const end = m[1] && m[2] ? Math.min(parseInt(m[2], 10), size - 1) : size - 1
    if (start > end || (!m[1] && parseInt(m[2], 10) === 0)) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    }
    return new Response(Readable.toWeb(fs.createReadStream(filePath, { start, end })) as ReadableStream, {
      status: 206,
      headers: {
        'Content-Type': mime,
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': String(end - start + 1),
        'Accept-Ranges': 'bytes',
      },
    })
  }
  return new Response(Readable.toWeb(fs.createReadStream(filePath)) as ReadableStream, {
    headers: { 'Content-Type': mime, 'Content-Length': String(stat.size), 'Accept-Ranges': 'bytes' },
  })
}
