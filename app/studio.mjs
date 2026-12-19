// How an installed studio starts. `npm run studio` serves the production build the installer made;
// `npm run studio:build` makes it (install and Update run that). Dev mode compiles every page again
// after each start (6-12 s per first click, ~4 GB RAM against ~0.3 GB; measured 2026-12-19).
//
// A build is only used for the exact commit it was made from. After a hand-run `git pull`, a failed
// build or in a clone that never ran the installer, the studio falls back to dev mode: slower, but
// it opens and never shows yesterday's app.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const APP = fileURLToPath(new URL('.', import.meta.url))

/** What a build depends on besides its files: the commit, and the one setting `next build` bakes in (next.config.ts headers). */
export function buildKey(app) {
  let commit
  try {
    commit = execFileSync('git', ['-c', 'safe.directory=*', '-C', app, 'rev-parse', 'HEAD'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim()
  } catch { return null }
  let env = ''
  try { env = readFileSync(join(app, '.env.local'), 'utf8') } catch { /* no settings file */ }
  const origin = process.env.RACCOON_FILM_STUDIO_ORIGIN ?? env.match(/^RACCOON_FILM_STUDIO_ORIGIN=(.*)$/m)?.[1] ?? ''
  return `${commit} ${origin.trim()}`.trim()
}

const stampFile = app => join(app, '.next', 'studio-build')

/** True when `.next` holds a finished build of exactly this version. */
export function buildIsCurrent(app) {
  const key = buildKey(app)
  if (!key || !existsSync(join(app, '.next', 'BUILD_ID'))) return false
  try { return readFileSync(stampFile(app), 'utf8') === key } catch { return false }
}

function next(args) {
  const bin = join(APP, 'node_modules', 'next', 'dist', 'bin', 'next')
  return spawnSync(process.execPath, [bin, ...args], { cwd: APP, stdio: 'inherit' }).status ?? 1
}

function build() {
  // Both markers go first: a build that fails half-way must not look like a finished one
  // (RunPod's entrypoint looks at BUILD_ID alone).
  rmSync(stampFile(APP), { force: true })
  rmSync(join(APP, '.next', 'BUILD_ID'), { force: true })
  const key = buildKey(APP)
  const code = next(['build'])
  if (code === 0 && key) writeFileSync(stampFile(APP), key)
  return code
}

function start(args) {
  // 127.0.0.1 only: the studio has no login. A later -H on the command line wins.
  const local = ['-H', '127.0.0.1', ...args]
  if (buildIsCurrent(APP)) return next(['start', ...local])
  console.log('[studio] No build of this version: starting in dev mode (slower). The launcher\'s Update or Reinstall makes one.')
  return next(['dev', '--webpack', ...local])
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  process.exitCode = args[0] === 'build' ? build() : start(args)
}
