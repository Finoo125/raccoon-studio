/**
 * Edit Video part 3's test round: getting its LoRAs onto disk, waiting for an idle ComfyUI, and the contact sheet.
 * Throwaway harness code.
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { RoundLora } from './edit-new-tasks-legs'

const sha256Of = async (file: string): Promise<string> => {
  const h = crypto.createHash('sha256')
  await pipeline(fs.createReadStream(file), h)
  return h.digest('hex')
}

/**
 * The file in `dir`: present (checked against its sha256), or downloaded to `<file>.part`, checked, then renamed.
 * One writer per file; a mismatch deletes the part file and throws. An existing file that does not match is never
 * overwritten: it throws instead.
 */
export async function ensureLora(dir: string, l: RoundLora): Promise<'present' | 'downloaded'> {
  const dest = path.join(dir, l.file)
  if (fs.existsSync(dest)) {
    if (l.sha256 && (await sha256Of(dest)) !== l.sha256.toLowerCase()) throw new Error(`${l.file}: sha256 of the file on disk differs`)
    return 'present'
  }
  let url = l.url
  if (!url && l.civitaiVersion) {
    const [{ downloadUrlFor }, { freshToken }] = await Promise.all([import('@/lib/civitai/client'), import('@/lib/civitai/oauth')])
    url = downloadUrlFor(l.civitaiVersion, await freshToken())
  }
  if (!url) throw new Error(`${l.file}: nowhere to download it from`)
  const part = `${dest}.part`
  fs.rmSync(part, { force: true })
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`${l.file}: HTTP ${res.status}`)
  await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), fs.createWriteStream(part))
  if (l.sha256 && (await sha256Of(part)) !== l.sha256.toLowerCase()) {
    fs.rmSync(part, { force: true })
    throw new Error(`${l.file}: sha256 does not match`)
  }
  fs.renameSync(part, dest)
  return 'downloaded'
}

/** Resolves once ComfyUI's queue has nothing running and nothing waiting. */
export async function waitIdle(base: string, pollMs = 5000): Promise<void> {
  for (;;) {
    const q = await fetch(`${base}/queue`).then((r) => r.json()).catch(() => null) as { queue_running?: unknown[]; queue_pending?: unknown[] } | null
    if (q && !q.queue_running?.length && !q.queue_pending?.length) return
    await new Promise((r) => setTimeout(r, pollMs))
  }
}

export interface SheetCell { file: string; strip: string; caption: string }
export interface SheetLeg { title: string; note: string; cells: SheetCell[] }
export interface SheetGroup { title: string; intro: string; legs: SheetLeg[] }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Part 2's dark contact sheet: groups, legs, three cells to a row; each cell a link to its clip around its strip. */
export function writeSheet(file: string, title: string, intro: string, groups: SheetGroup[]): void {
  const cell = (c: SheetCell) => `<figure><a href="${esc(c.file)}"><img src="${esc(c.strip)}" loading="lazy"></a><figcaption>${esc(c.caption)}</figcaption></figure>`
  fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{background:#14161c;color:#e8e8ea;font:14px system-ui;margin:24px}h2{margin:34px 0 4px}h3{margin:14px 0 6px;font-size:14px;color:#c8c8cc}p{color:#9aa0aa;margin:0 0 10px;max-width:1100px}
.row{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:10px}figure{margin:0}img{width:100%;border-radius:8px;display:block}figcaption{font-size:12px;color:#9aa0aa;margin-top:4px;white-space:pre-line}</style>
<h1>${esc(title)}</h1><p>${esc(intro)}</p>
${groups.map((g) => `<h2>${esc(g.title)}</h2><p>${esc(g.intro)}</p>${g.legs.map((l) => `<h3>${esc(l.title)}</h3><p>${esc(l.note)}</p><div class="row">${l.cells.map(cell).join('')}</div>`).join('')}`).join('\n')}`)
}
