export type FeatureKind = 'core' | 'addon'

/**
 * Visual nav grouping (order = display order; owner, 2026-12-01), each group titled in a bracket above its buttons
 * (`GROUP_CAPTION`) and every page one click away (no dropdown):
 * - 'generate' → the Generate pages (Image · Video · Audio).
 * - 'edit' → the Edit pages (Image · Video) and Media Editing once unlocked.
 * - 'library' → Gallery and Models: what you made, and what you draw with.
 * - 'system' → the "Supporters" store link (drawn by the layout), then Tools, Backup & Restore, Logs and Settings as
 *   icon buttons (`iconOnly`): visited rarely, and labelled they pushed the top bar past its width.
 */
export type FeatureGroup = 'generate' | 'edit' | 'library' | 'system'

export interface FeatureModelReq {
  name: string
  path: string
  url: string
}

export interface FeatureDef {
  /** Stable id; for add-ons this is also the entitlement id. */
  id: string
  label: string
  /** Its button's text inside a captioned group ("Image" under Generate); `label` stays its title and aria-label. */
  short?: string
  /** Its button shows only the icon (the System pages); `label` is its title and aria-label. */
  iconOnly?: boolean
  href: string
  /** lucide-react icon name, resolved by the nav component. */
  icon: string
  kind: FeatureKind
  /** Which visual cluster the item sits in within the top bar. */
  group: FeatureGroup
  /** Add-on only: one line on what it does, for its card on the Supporters page. */
  blurb?: string
  /** Add-on only: ComfyUI assets ensured on unlock (reuses the Models download flow). */
  requires?: { models?: FeatureModelReq[] }
  /**
   * Entitlement-only: gates a feature that lives *inside* another page rather
   * than on one of its own, so it must never appear as a nav tab. It still
   * belongs in this registry — the Add-ons page and the key/entitlement flow
   * both read from here, and a second source of truth for "what is purchasable"
   * is exactly how the two drift apart.
   */
  navHidden?: boolean
  /**
   * Add-on only: held back from this release. Absent = on sale, and a key
   * unlocks it. Both values mean **no key grants it** (`verifyKey` filters
   * them out, so keys minted before the hold-back stop granting them too —
   * and start granting again, with no re-mint, once the marker is removed):
   * - `'soon'`     → still listed on the Add-ons page, as "Soon available".
   * - `'unlisted'` → not shown at all. Built, but not part of this release.
   *
   * Deleting the marker is the whole release switch for an add-on — that is
   * also how you re-enable one locally while working on it.
   */
  release?: 'soon' | 'unlisted'
  /** More pages that light this menu entry (Media Editing: Video Editing beside Photo Editing). */
  also?: string[]
}

/**
 * Media Editing's one release switch (spec 2026-11-29-video-editing-design §1, owner 2026-11-30). Off: Video Editing
 * is held back (the unlisted `movie-maker` add-on opens it, `RACCOON_PRIVATE_ADDONS`), Photo Editing is as it was.
 * On: the Photo Editing add-on becomes **Media Editing**, one menu entry for both editors (a Photo | Video switch on
 * each), and unlocks Video Editing; `movie-maker` keeps only the Director. Nothing else needs changing to release it.
 */
export const VIDEO_EDITING_RELEASED = true
/** The Director's own unlock (`/movie/director`, `/api/director`): it stays on the unlisted add-on after the release. */
export const DIRECTOR_UNLOCK = 'movie-maker'
/** The entitlement every Video Editing page, `/api/movies/*` route and way-in button checks. */
export const VIDEO_EDITING_UNLOCK: 'photo-editor' | 'movie-maker' = VIDEO_EDITING_RELEASED ? 'photo-editor' : 'movie-maker'

/** The registry before or after Media Editing's release; `FEATURES` is the current one. Menu order = array order. */
export function featuresFor(released: boolean): FeatureDef[] {
  return [
    { id: 'generate',        label: 'Generate Image', short: 'Image', href: '/generate',        icon: 'Wand2',        kind: 'core', group: 'generate' },
    { id: 'edit-image',      label: 'Edit Image',     short: 'Image', href: '/edit-image',      icon: 'Pencil',       kind: 'core', group: 'edit' },
    { id: 'generate-videos', label: 'Generate Video', short: 'Video', href: '/generate-videos', icon: 'Clapperboard', kind: 'core', group: 'generate' },
    { id: 'edit-video',      label: 'Edit Video',     short: 'Video', href: '/edit-video',      icon: 'Scissors',     kind: 'core', group: 'edit' },
    { id: 'generate-audio',  label: 'Generate Audio', short: 'Audio', href: '/generate-audio',  icon: 'AudioLines',   kind: 'core', group: 'generate' },
    { id: 'gallery',         label: 'Gallery',        href: '/gallery',         icon: 'Images',            kind: 'core',  group: 'library' },
    { id: 'models',          label: 'Models',         href: '/models',          icon: 'Package',           kind: 'core',  group: 'library' },
    released
      ? { id: 'photo-editor', label: 'Media Editing', short: 'Media', href: '/photo-editing', icon: 'SlidersHorizontal', kind: 'addon', group: 'edit',
          also: ['/video-editing'], blurb: 'Crop, grade and mask your pictures, and cut, colour and finish your videos.' }
      : { id: 'photo-editor', label: 'Photo Editing', short: 'Photo', href: '/photo-editing', icon: 'SlidersHorizontal', kind: 'addon', group: 'edit',
          blurb: 'Crop, grade and mask your pictures — colour wheels, tone curves and filters.' },
    // Lives inside Generate Image's and Generate Video's prompt boxes ("Help me
    // write", components/generation/PromptHelper), not on a page of its own —
    // hence navHidden, like ltx-director below.
    { id: 'prompt-builder',  label: 'Prompt Helper',  href: '/generate',        icon: 'PencilRuler',       kind: 'addon', group: 'system', navHidden: true,
      blurb: 'Turn your idea into a great prompt for your pictures and videos — no tags, no guesswork.' },
    // Movie Maker grown into Video Editing. Held back, it is this unlisted add-on's menu entry; released, Media Editing
    // (photo-editor) unlocks it and this id only keeps the Director (/movie/director, /api/director).
    released
      ? { id: 'movie-maker', label: 'Movie Maker', href: '/video-editing', icon: 'Film', kind: 'addon', group: 'edit', requires: { models: [] }, release: 'unlisted', navHidden: true }
      : { id: 'movie-maker', label: 'Video Editing', href: '/video-editing', icon: 'Film', kind: 'addon', group: 'edit', requires: { models: [] }, release: 'unlisted' },
    // A mode inside Generate Video, not a page — hence navHidden. `href` still
    // points at where it lives so the Add-ons entry can link somewhere real.
    { id: 'ltx-director',    label: 'LTX 2.3 Director', href: '/generate-videos', icon: 'Clapperboard',    kind: 'addon', group: 'system', navHidden: true,
      blurb: 'Plan a whole scene on a timeline and render it as one film.' },
    // A tab inside the Models page, not a page of its own — hence navHidden,
    // exactly like ltx-director above. `href` points at where it lives so the
    // Add-ons entry can link somewhere real.
    { id: 'civitai-browser', label: 'Civitai Browser', href: '/models', icon: 'Package', kind: 'addon', group: 'system', navHidden: true,
      blurb: 'Search Civitai and download LoRAs and checkpoints straight into the app.' },
    // The creator's own link from their private Video Helper app into Generate Video / Qwen Edit
    // (lib/generation/helper-handoff.ts). Never for sale and never listed: only RACCOON_PRIVATE_ADDONS opens it.
    { id: 'video-helper-link', label: 'Video Helper link', href: '/generate-videos', icon: 'Link', kind: 'addon', group: 'system', navHidden: true, release: 'unlisted' },
    { id: 'tools',           label: 'Tools',          href: '/tools',           icon: 'Wrench',            kind: 'core',  group: 'system', iconOnly: true },
    // Its own entry rather than a panel inside Tools: it is the one thing here
    // people go looking for by name, usually right before a reinstall.
    { id: 'backup',          label: 'Backup & Restore', href: '/backup',        icon: 'Archive',           kind: 'core',  group: 'system', iconOnly: true },
    { id: 'logs',            label: 'Logs',           href: '/logs',            icon: 'ScrollText',        kind: 'core',  group: 'system', iconOnly: true },
    { id: 'settings',        label: 'Settings',       href: '/settings',        icon: 'Settings',          kind: 'core',  group: 'system', iconOnly: true },
  ]
}

export const FEATURES: FeatureDef[] = featuresFor(VIDEO_EDITING_RELEASED)

/** Whether a menu entry is the page at `pathname` (its own route or one of `also`, exact or nested). */
export const isNavActive = (f: FeatureDef, pathname: string): boolean =>
  [f.href, ...(f.also ?? [])].some((h) => pathname === h || pathname.startsWith(`${h}/`))

/** The Photo | Video switch shows when both editors are unlocked (Media Editing). */
export const mediaSwitchShown = (unlocked: ReadonlySet<string>): boolean =>
  unlocked.has('photo-editor') && unlocked.has(VIDEO_EDITING_UNLOCK)

/** Display order of the visual nav groups. */
export const GROUP_ORDER: FeatureGroup[] = ['generate', 'edit', 'library', 'system']

/** The name drawn under a group's buttons; groups without one have no caption. */
export const GROUP_CAPTION: Record<FeatureGroup, string> = { generate: 'Generate', edit: 'Edit', library: 'Library', system: 'System' }

/** The visible nav split into its visual groups, in display order (each always non-empty). */
export function navGroups(unlocked: string[]): { group: FeatureGroup; items: FeatureDef[] }[] {
  const visible = visibleNav(unlocked)
  return GROUP_ORDER.map((group) => ({
    group,
    items: visible.filter((f) => f.group === group),
  })).filter((g) => g.items.length > 0)
}

export const coreFeatures = (): FeatureDef[] => FEATURES.filter((f) => f.kind === 'core')
export const addonFeatures = (features = FEATURES): FeatureDef[] => features.filter((f) => f.kind === 'addon')
export const addonIds = (features = FEATURES): string[] => addonFeatures(features).map((f) => f.id)

/**
 * An add-on's hold-back, for UI that must not promise a key unlock no key can
 * give: a `'soon'` add-on is locked for everyone, owners included.
 */
export const addonRelease = (id: string): FeatureDef['release'] =>
  FEATURES.find((f) => f.id === id)?.release

/** Add-ons a key may actually unlock — everything not held back by `release`. */
export const sellableAddonIds = (features = FEATURES): string[] =>
  addonFeatures(features).filter((f) => !f.release).map((f) => f.id)

/** Add-ons the Add-ons page lists (on sale + "soon"), in registry order. */
export const listedAddons = (features = FEATURES): FeatureDef[] =>
  addonFeatures(features).filter((f) => f.release !== 'unlisted')

/**
 * Core features plus any unlocked add-ons, in registry order.
 *
 * `navHidden` entries are excluded even when unlocked: they are entitlements for
 * something embedded in another page, so a tab for them would lead nowhere.
 */
export function visibleNav(unlocked: string[], features = FEATURES): FeatureDef[] {
  const unlockedSet = new Set(unlocked)
  return features.filter((f) => !f.navHidden && (f.kind === 'core' || unlockedSet.has(f.id)))
}

/**
 * The add-on feature id a page path belongs to (exact or nested), else null.
 *
 * `navHidden` entries are skipped: their `href` points at the page they live
 * *inside*, which is a core page. Matching on it would lock that whole page
 * behind the embedded feature's entitlement — e.g. `ltx-director` would gate
 * all of Generate Video, not just Director mode.
 */
export function isAddonRoute(pathname: string, features = FEATURES): string | null {
  const match = addonFeatures(features).find((f) => !f.navHidden && isNavActive(f, pathname))
  return match ? match.id : null
}

/** Map an add-on API path prefix to its feature id, else null. */
const API_FEATURE_MAP: { prefix: string; feature: string }[] = [
  { prefix: '/api/photo-edit', feature: 'photo-editor' },
  { prefix: '/api/prompt-builder', feature: 'prompt-builder' },
  { prefix: '/api/movies', feature: VIDEO_EDITING_UNLOCK },
  { prefix: '/api/director', feature: 'movie-maker' },
]

export function featureForApiPath(pathname: string): string | null {
  const match = API_FEATURE_MAP.find((e) => pathname.startsWith(e.prefix))
  return match ? match.feature : null
}
