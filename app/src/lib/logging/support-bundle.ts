import ltx23 from '../../../workflows/LTX23.json'
import ltx23Director from '../../../workflows/LTX23-Director.json'
import anima from '../../../workflows/image_anima_preview.json'
import sdxl from '../../../workflows/image_sdxl.json'
import zImage from '../../../workflows/image_z_image_turbo.json'
import krea2 from '../../../workflows/image_krea2.json'
import qwen21 from '../../../workflows/image_qwen21.json'
import moss from '../../../workflows/image_moss.json'
import klein from '../../../workflows/image_flux3_klein.json'
import h3Image from '../../../workflows/image_h3_image.json'
import minimaxH3 from '../../../workflows/MinimaxH3.json'

/**
 * One plain-text file a user can attach in Discord when something breaks.
 *
 * Deliberately NOT an archive: the point is that a supporter can read it
 * inline. Text needs no extraction, previews in Discord, and costs us no zip
 * dependency (`tar` exists, but only because the installer checks for it).
 *
 * The section list is drawn from what actually cost us diagnosis time, not from
 * "everything we could dump": the raw logs alone did not explain either of the
 * two bugs reported on 2026-07-25 — one needed ComfyUI's loaded node classes
 * (a custom-node pack silently failed to import) and the other needed the model
 * lists ComfyUI reports per loader. Both are here.
 */

/** Log-file tails, in lines. comfyui.err carries the node import tracebacks. */
export const TAIL_LINES: Record<string, number> = {
  'comfyui.err': 400,
  'comfyui.log': 200,
  install: 300,
  app: 400,
  server: 500,
}

/**
 * ComfyUI colours its log; the codes are noise in a file people read in a
 * text editor or a Discord preview.
 */
export function stripAnsi(text: string): string {
  // The ESC byte is half the sequence — matching only "[32m" would leave a
  // stray control character in a file people open in a text editor.
  return text.replace(/\x1b\[[0-9;]*m/g, '')
}

/**
 * ComfyUI's own in-memory log (`/internal/logs/raw`), newest instance.
 *
 * This is the authoritative startup log and the only one guaranteed to belong
 * to the ComfyUI we are actually talking to: `logs/comfyui.err` is written by
 * our start script, so it is stale or absent whenever ComfyUI was started some
 * other way, or when the app is pointed at a second install. Chasing the
 * 2026-07-25 video bug, the on-disk log was a day old and the answer — a
 * `Cannot import … (IMPORT FAILED)` traceback — was only ever here.
 */
export function formatServerLog(payload: unknown): string {
  const entries = (payload as { entries?: { m?: string }[] } | null)?.entries
  if (!Array.isArray(entries)) return ''
  return stripAnsi(entries.map((e) => e?.m ?? '').join(''))
}

/**
 * Pack-provided nodes the default-on optional stages need. The bundled
 * workflow JSONs are scanned automatically (see `requiredNodeClasses`), but
 * these are appended by the graph helpers at build time, so they appear in no
 * template. Kept to the stages that are ON by default — a miss here breaks
 * generation for someone who changed nothing.
 */
const HELPER_NODES = [
  'FaceDetailer',
  'UltralyticsDetectorProvider',
  'SAMLoader',
  'UpscaleModelLoader',
  'ImageUpscaleWithModel',
  'ReActorFaceSwap',
]

type Graph = Record<string, { class_type?: string }>

/**
 * Every shipped template, keyed by filename.
 *
 * Keyed rather than a bare list so a test can compare it against what is
 * actually on disk. Krea2 shipped without being added here and went unchecked
 * for a release; nothing caught it, because an unscanned family is silent —
 * and checking the *union of class names* does not catch it either, since a
 * family built from core nodes contributes nothing the others lack. Only
 * comparing filenames finds it.
 */
export const SCANNED_TEMPLATES: Record<string, unknown> = {
  'LTX23.json': ltx23,
  'LTX23-Director.json': ltx23Director,
  'image_anima_preview.json': anima,
  'image_sdxl.json': sdxl,
  'image_z_image_turbo.json': zImage,
  'image_krea2.json': krea2,
  'image_qwen21.json': qwen21,
  'image_moss.json': moss,
  'image_flux3_klein.json': klein,
  'image_h3_image.json': h3Image,
  'MinimaxH3.json': minimaxH3,
}

/**
 * Every node class the shipped workflows submit. A class missing from ComfyUI's
 * `/object_info` is the `missing_node_type` error the user will hit, named
 * before they hit it.
 */
export function requiredNodeClasses(): string[] {
  const found = new Set<string>(HELPER_NODES)
  for (const graph of Object.values(SCANNED_TEMPLATES) as Graph[]) {
    for (const node of Object.values(graph)) {
      if (node?.class_type) found.add(node.class_type)
    }
  }
  return [...found].sort()
}

/**
 * Add-on unlock keys are `<base64url payload>.<base64url signature>`, and this
 * file is meant to be posted in public channels. Nothing logs a key today; this
 * is here so that a future log line cannot quietly turn a support request into
 * a licence leak.
 */
export function redactSecrets(text: string): string {
  return text
    .replace(/[A-Za-z0-9_-]{32,}\.[A-Za-z0-9_-]{32,}/g, '[redacted-key]')
    .replace(/("?\b(?:api[_-]?key|token|secret|password)\b"?\s*[:=]\s*"?)([^\s",}]+)/gi, '$1[redacted]')
}

/** The last `max` non-empty-trailing lines of a file's text. */
export function tailLines(text: string, max: number): string {
  const lines = text.replace(/\s+$/, '').split('\n')
  if (lines.length <= max) return lines.join('\n')
  return [`… (${lines.length - max} earlier lines trimmed)`, ...lines.slice(-max)].join('\n')
}

export interface BundleSection {
  title: string
  body: string
}

export interface BundleInput {
  generatedAt: string
  app: Record<string, string>
  /** Whitelisted config only — never the raw environment (it holds secrets). */
  paths: Record<string, string>
  comfyui: {
    reachable: boolean
    baseUrl: string
    error?: string
    systemStats?: unknown
    /** Node classes ComfyUI has loaded; empty when unreachable. */
    loadedNodes: string[]
    /** Loader node → filenames it offers. */
    models: Record<string, string[]>
    /** The running instance's own log — see `formatServerLog`. */
    serverLog?: string
  }
  /** Log filename → full text, already read off disk. */
  logs: Record<string, string>
  /**
   * Python packages in ComfyUI's venv, `name==version`.
   *
   * Not decoration: ComfyUI's own text stack is built on `transformers`, and
   * pinned-versions.txt pins git revisions of node packs — NOT pip packages —
   * so a fresh install takes whatever the index served that day. A live pod hit
   * `MistralConverter.__init__() missing 1 required positional argument:
   * 'vocab_file'` loading Ernie's text encoder, and the one number needed to
   * diagnose it was not recoverable from a bundle. Now it is.
   */
  pythonPackages?: string[]
}

function heading(title: string): string {
  return `\n${'='.repeat(72)}\n  ${title}\n${'='.repeat(72)}\n`
}

function kv(rows: Record<string, string>): string {
  const width = Math.max(0, ...Object.keys(rows).map((k) => k.length))
  return Object.entries(rows)
    .map(([k, v]) => `  ${k.padEnd(width)}  ${v}`)
    .join('\n')
}

/** Assemble the bundle text. Pure — the route does the IO and hands it in. */
export function buildSupportBundle(input: BundleInput): string {
  const { comfyui } = input
  const out: string[] = [
    'Raccoon Studio — Support Bundle',
    `Generated: ${input.generatedAt}`,
    '',
    'Attach this whole file to your support request.',
    'It contains no add-on keys; file paths include your Windows username.',
  ]

  out.push(heading('App'), kv(input.app))
  if (input.pythonPackages?.length) {
    out.push(heading(`Python packages (${input.pythonPackages.length})`))
    out.push(input.pythonPackages.map((l) => `  ${l}`).join('\n'))
  }
  out.push(heading('Configuration'), kv(input.paths))

  out.push(heading('ComfyUI'))
  if (!comfyui.reachable) {
    out.push(
      `  NOT REACHABLE at ${comfyui.baseUrl}`,
      `  ${comfyui.error ?? 'no further detail'}`,
      '',
      '  Nothing can generate while ComfyUI is down — start it first, then',
      '  create this bundle again so the sections below are filled in.',
    )
  } else {
    out.push(
      kv({ 'base url': comfyui.baseUrl, 'node classes loaded': String(comfyui.loadedNodes.length) }),
      '',
      JSON.stringify(comfyui.systemStats ?? {}, null, 2),
    )
  }

  // The headline check: a pack that failed to import takes all of its nodes
  // with it, and ComfyUI reports that only as `missing_node_type` mid-generate.
  out.push(heading('Required nodes MISSING from ComfyUI'))
  if (!comfyui.reachable) {
    out.push('  (skipped — ComfyUI unreachable)')
  } else {
    const missing = requiredNodeClasses().filter((c) => !comfyui.loadedNodes.includes(c))
    out.push(
      missing.length === 0
        ? '  None — every node the shipped workflows use is loaded.'
        : [
            '  These are referenced by the shipped workflows but are NOT loaded.',
            '  A custom-node pack most likely failed to import, which takes every',
            '  node in that pack with it. Search the ComfyUI server log below for',
            '  "IMPORT FAILED" — the traceback names the pack and the reason.',
            '',
            ...missing.map((c) => `    !! ${c}`),
          ].join('\n'),
    )
  }

  // Placed before the on-disk logs on purpose: this one provably belongs to the
  // running instance, and the file-based ones may not.
  out.push(heading('ComfyUI server log (from the running instance)'))
  out.push(
    comfyui.serverLog?.trim()
      ? tailLines(comfyui.serverLog, TAIL_LINES.server)
      : '  (unavailable — ComfyUI unreachable, or too old to expose /internal/logs/raw)',
  )

  out.push(heading('Models ComfyUI can see'))
  if (!comfyui.reachable) {
    out.push('  (skipped — ComfyUI unreachable)')
  } else {
    out.push(
      '  A model on disk but absent here means ComfyUI is not reading the folder',
      '  it was downloaded into. Compare with COMFYUI_MODELS_DIR above.',
      '',
      Object.entries(comfyui.models)
        .map(([loader, names]) =>
          names.length === 0
            ? `  ${loader}: (none)`
            : `  ${loader} (${names.length}):\n${names.map((n) => `      ${n}`).join('\n')}`,
        )
        .join('\n'),
    )
  }

  for (const [name, text] of Object.entries(input.logs)) {
    out.push(heading(`logs/${name}`))
    out.push(text.trim() ? text : '  (empty)')
  }

  return redactSecrets(out.join('\n')) + '\n'
}
