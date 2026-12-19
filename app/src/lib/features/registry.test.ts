import { describe, it, expect } from 'vitest'
import {
  FEATURES, addonRelease, coreFeatures, addonIds, sellableAddonIds, listedAddons,
  visibleNav, isAddonRoute, featureForApiPath, navGroups, featuresFor, isNavActive, mediaSwitchShown, GROUP_CAPTION,
  VIDEO_EDITING_RELEASED, VIDEO_EDITING_UNLOCK,
} from './registry'

describe('feature registry', () => {
  it('marks the five paid features and the private Video Helper link as add-ons', () => {
    expect(addonIds().sort()).toEqual([
      'civitai-browser', 'ltx-director', 'movie-maker', 'photo-editor', 'prompt-builder', 'video-helper-link',
    ])
  })

  it('ltx-director is entitlement-only — never a nav tab, even unlocked', () => {
    // It is a mode inside Generate Video, so a tab for it would lead nowhere.
    expect(visibleNav([]).map((f) => f.id)).not.toContain('ltx-director')
    expect(visibleNav(['ltx-director']).map((f) => f.id)).not.toContain('ltx-director')
    // ...but it must still be sold on the Add-ons page.
    expect(addonIds()).toContain('ltx-director')
  })

  it('ltx-director does not gate the whole Generate Video page', () => {
    // Its href points at the page it lives inside. Matching that in
    // isAddonRoute would lock a core page behind an add-on entitlement.
    expect(isAddonRoute('/generate-videos')).toBeNull()
    expect(isAddonRoute('/generate-videos/anything')).toBeNull()
    // Real add-on routes still resolve.
    expect(isAddonRoute('/video-editing')).toBe('photo-editor')
  })

  it('prompt-builder lives inside Generate Image: never a tab, never gates the page', () => {
    expect(visibleNav(['prompt-builder']).map((f) => f.id)).not.toContain('prompt-builder')
    expect(isAddonRoute('/generate')).toBeNull()
    expect(addonIds()).toContain('prompt-builder')
  })

  it('featureForApiPath maps the prompt-builder API prefix', () => {
    expect(featureForApiPath('/api/prompt-builder/generate')).toBe('prompt-builder')
  })

  it('core features are everything else', () => {
    expect(coreFeatures().map((f) => f.id)).toEqual([
      'generate', 'edit-image', 'generate-videos', 'edit-video', 'generate-audio', 'gallery', 'models', 'tools', 'backup', 'logs', 'settings',
    ])
  })

  it('visibleNav with nothing unlocked = core only, original order', () => {
    expect(visibleNav([]).map((f) => f.id)).toEqual([
      'generate', 'edit-image', 'generate-videos', 'edit-video', 'generate-audio', 'gallery', 'models', 'tools', 'backup', 'logs', 'settings',
    ])
  })

  it('visibleNav includes an unlocked add-on in registry order', () => {
    expect(visibleNav(['photo-editor']).map((f) => f.id)).toEqual([
      'generate', 'edit-image', 'generate-videos', 'edit-video', 'generate-audio', 'gallery', 'models', 'photo-editor', 'tools', 'backup', 'logs', 'settings',
    ])
  })

  it('isAddonRoute maps add-on paths (incl. nested) to feature ids', () => {
    expect(isAddonRoute('/photo-editing')).toBe('photo-editor')
    expect(isAddonRoute('/video-editing')).toBe('photo-editor')
    expect(isAddonRoute('/video-editing/123')).toBe('photo-editor')
    expect(isAddonRoute('/gallery')).toBeNull()
  })

  // The owner's menu (2026-12-01): the generate pages together, the edit pages together, each with its caption.
  // The owner's menu (2026-12-01): every group under a bracketed title, every page one click away (no dropdown).
  it('navGroups clusters the nav into generate · edit · library · system', () => {
    const groups = navGroups([])
    const ids = (g: string) => groups.find((x) => x.group === g)!.items.map((f) => f.id)
    expect(groups.map((g) => g.group)).toEqual(['generate', 'edit', 'library', 'system'])
    expect(ids('generate')).toEqual(['generate', 'generate-videos', 'generate-audio'])
    expect(ids('edit')).toEqual(['edit-image', 'edit-video'])
    expect(ids('library')).toEqual(['gallery', 'models'])
    expect(ids('system')).toEqual(['tools', 'backup', 'logs', 'settings'])
  })

  it('Media Editing, once unlocked, sits in the Edit group', () => {
    expect(navGroups(['photo-editor']).find((g) => g.group === 'edit')!.items.map((f) => f.id))
      .toEqual(['edit-image', 'edit-video', 'photo-editor'])
  })

  it('titles every group; Generate and Edit buttons show short names, the System pages only icons', () => {
    expect(GROUP_CAPTION).toEqual({ generate: 'Generate', edit: 'Edit', library: 'Library', system: 'System' })
    const items = navGroups(['photo-editor']).flatMap((g) => g.items)
    expect(Object.fromEntries(items.filter((f) => f.short).map((f) => [f.id, f.short]))).toEqual({
      generate: 'Image', 'generate-videos': 'Video', 'generate-audio': 'Audio',
      'edit-image': 'Image', 'edit-video': 'Video', 'photo-editor': 'Media',
    })
    expect(items.filter((f) => f.iconOnly).map((f) => f.id)).toEqual(['tools', 'backup', 'logs', 'settings'])
  })

  it('featureForApiPath maps add-on API prefixes to feature ids', () => {
    expect(featureForApiPath('/api/photo-edit/save')).toBe('photo-editor')
    expect(featureForApiPath('/api/movies/123/export')).toBe('photo-editor')
    expect(featureForApiPath('/api/director/abc/beat')).toBe('movie-maker')
    expect(featureForApiPath('/api/gallery')).toBeNull()
  })
})

describe('release gating', () => {
  it('Photo Editing, the Prompt Helper, LTX 2.3 Director and Civitai Browser are on sale', () => {
    expect(sellableAddonIds()).toEqual(['photo-editor', 'prompt-builder', 'ltx-director', 'civitai-browser'])
  })

  it('the Add-ons page lists the four released add-ons, in registry order', () => {
    expect(listedAddons().map((f) => f.id))
      .toEqual(['photo-editor', 'prompt-builder', 'ltx-director', 'civitai-browser'])
  })

  // Listed 2026-10-26 for 2.0: one unlock for "Help me write" in Generate Image
  // and Generate Video. Lives inside those pages, so never a tab of its own.
  it('the Prompt Helper is sold but never a nav tab', () => {
    expect(addonRelease('prompt-builder')).toBeUndefined()
    expect(visibleNav(['prompt-builder']).map((f) => f.id)).not.toContain('prompt-builder')
    expect(isAddonRoute('/generate')).toBeNull()
  })

  // navHidden keeps it out of the top bar — it is a tab inside the Models page,
  // so a nav entry would lead somewhere that looks identical. It must still be
  // sold, which is the same pairing ltx-director has.
  it('Civitai Browser is sold but never a nav tab', () => {
    expect(sellableAddonIds()).toContain('civitai-browser')
    expect(visibleNav(['civitai-browser']).map((f) => f.id)).not.toContain('civitai-browser')
  })

  // Released 2026-08-22. Keys minted while it was held back listed photo-editor
  // all along and were filtered down to nothing; removing the marker is what
  // makes them grant it, with no re-mint. That is the property worth pinning:
  // a regression here silently un-sells an add-on people have already paid for.
  it('Photo Editing carries no release marker, so a key unlocks it', () => {
    expect(listedAddons().find((f) => f.id === 'photo-editor')!.release).toBeUndefined()
    expect(sellableAddonIds()).toContain('photo-editor')
  })

  it('held-back add-ons keep gating their own routes and APIs', () => {
    // Held back, not deleted: dropping off the store page must not make the Director free to anyone who calls it.
    // Video Editing itself is Media Editing's since its release (2026-11-30).
    expect(sellableAddonIds()).not.toContain('movie-maker')
    expect(featureForApiPath('/api/director/1')).toBe('movie-maker')
    expect(isAddonRoute('/video-editing')).toBe('photo-editor')
    expect(featureForApiPath('/api/prompt-builder/generate')).toBe('prompt-builder')
    expect(featureForApiPath('/api/movies/1')).toBe('photo-editor')
    expect(featureForApiPath('/api/photo-edit/save')).toBe('photo-editor')
  })

  // Free for everyone since 2026-10-26 (2.0): no add-on to unlock, and
  // Generate Video stays a core page.
  it('Video Edit is not an add-on', () => {
    expect(FEATURES.find((x) => x.id === 'video-edit')).toBeUndefined()
    expect(isAddonRoute('/generate-videos')).toBeNull()
  })

  it('tells the UI which add-ons cannot be unlocked yet', () => {
    expect(addonRelease('movie-maker')).toBe('unlisted')
    expect(addonRelease('ltx-director')).toBeUndefined()
    expect(addonRelease('no-such-thing')).toBeUndefined()
  })
})

// Found 2026-11-28: Edit Video's menu entry showed as an empty pill, because the top bar draws an icon only if its
// name is in the layout's own map. A registry row whose icon the map lacks fails here.
describe('menu icons', () => {
  it('the top bar knows the icon of every menu entry', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const layout = fs.readFileSync(path.resolve(__dirname, '../../app/(studio)/layout.tsx'), 'utf8')
    const map = /const ICONS[^=]*=\s*\{([^}]*)\}/.exec(layout)?.[1] ?? ''
    const known = new Set(map.split(/[\s,]+/).filter(Boolean))
    const { FEATURES } = await import('./registry')
    for (const f of FEATURES.filter((x) => !x.navHidden)) expect(known.has(f.icon), `${f.id}: ${f.icon}`).toBe(true)
  })
})


describe('the release switch (featuresFor)', () => {
  const ids = (fs: { id: string }[]) => fs.map((f) => f.id)
  const labels = (fs: { label: string }[]) => fs.map((f) => f.label)

  it('before release: Photo Editing as today, Video Editing only with movie-maker', () => {
    const before = featuresFor(false)
    expect(labels(visibleNav(['photo-editor'], before))).toContain('Photo Editing')
    expect(visibleNav(['photo-editor'], before).some((f) => f.href === '/video-editing')).toBe(false)
    const both = visibleNav(['photo-editor', 'movie-maker'], before)
    expect(both.find((f) => f.href === '/video-editing')?.label).toBe('Video Editing')
    expect(listedAddons(before).find((f) => f.id === 'photo-editor')?.label).toBe('Photo Editing')
  })

  it('after release: one Media Editing entry, lit on both editors, unlocked by Photo Editing', () => {
    const after = featuresFor(true)
    const nav = visibleNav(['photo-editor'], after)
    const media = nav.find((f) => f.id === 'photo-editor')!
    expect(media).toMatchObject({ label: 'Media Editing', href: '/photo-editing' })
    expect(nav.some((f) => f.href === '/video-editing')).toBe(false)
    expect(isNavActive(media, '/video-editing/abc')).toBe(true)
    expect(isNavActive(media, '/photo-editing')).toBe(true)
    expect(isNavActive(media, '/video')).toBe(false)
    expect(visibleNav(['movie-maker'], after).some((f) => f.href === '/video-editing')).toBe(false)
    expect(isAddonRoute('/video-editing/abc', after)).toBe('photo-editor')
    const listed = listedAddons(after).find((f) => f.id === 'photo-editor')!
    expect(listed.label).toBe('Media Editing')
    expect(listed.blurb).toMatch(/pictures/)
    expect(listed.blurb).toMatch(/videos/)
    expect(ids(listedAddons(after))).not.toContain('movie-maker')
    expect(sellableAddonIds(after)).not.toContain('movie-maker')
    expect(addonIds(after).sort()).toEqual(addonIds(featuresFor(false)).sort())
  })

  it('the Photo | Video switch shows only with both editors unlocked', () => {
    expect(mediaSwitchShown(new Set(['photo-editor', VIDEO_EDITING_UNLOCK]))).toBe(true)
    expect(mediaSwitchShown(new Set(['photo-editor']))).toBe(VIDEO_EDITING_UNLOCK === 'photo-editor')
    expect(mediaSwitchShown(new Set(['movie-maker']))).toBe(false)
    expect(mediaSwitchShown(new Set())).toBe(false)
  })

  it('the unlock follows the switch', () => {
    expect(VIDEO_EDITING_UNLOCK).toBe(VIDEO_EDITING_RELEASED ? 'photo-editor' : 'movie-maker')
    expect(featureForApiPath('/api/movies/1')).toBe(VIDEO_EDITING_UNLOCK)
    expect(featureForApiPath('/api/director/1')).toBe('movie-maker')
  })
})

describe('released (part 5)', () => {
  it('Media Editing is on sale: one menu entry lit on both editors, unlocked by the Photo Editing add-on', () => {
    expect(VIDEO_EDITING_RELEASED).toBe(true)
    const nav = visibleNav(['photo-editor'])
    expect(nav.filter((f) => f.kind === 'addon').map((f) => [f.label, f.group])).toEqual([['Media Editing', 'edit']])
    expect(isNavActive(nav.find((f) => f.id === 'photo-editor')!, '/video-editing')).toBe(true)
    expect(listedAddons().find((f) => f.id === 'photo-editor')?.label).toBe('Media Editing')
    expect(featureForApiPath('/api/movies/1')).toBe('photo-editor')
  })
})
