'use client'

import Link from 'next/link'
import Image from 'next/image'
import { usePathname, useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { Wand2, Pencil, Clapperboard, Scissors, AudioLines, Images, Film, Package, ScrollText, ListOrdered, SlidersHorizontal, Puzzle, PencilRuler, Settings, Wrench, Archive, Rocket, CircleHelp } from 'lucide-react'
import { guideUrl } from '@/lib/portal'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Toaster } from '@/components/ui/sonner'
import ComfyUIStatus from '@/components/ComfyUIStatus'
import QueueProvider from '@/components/queue/QueueProvider'
import SystemMonitor from '@/components/SystemMonitor'
import { useQueueStore } from '@/lib/comfyui/queue'
import { GROUP_CAPTION, isNavActive, navGroups } from '@/lib/features/registry'
import { useAddonStore } from '@/lib/addons/store'
import { Fragment, useEffect, useState, useSyncExternalStore } from 'react'
import { embedMessage, isEmbedded } from '@/lib/embed'
import QueuePanel from '@/components/queue/QueuePanel'
import SetupOffer from '@/components/setup/SetupOffer'
import { SETUP_EVENT, setupDone } from '@/lib/setup/state'
import GuidedTour from '@/components/GuidedTour'
import ContinueVideoDialog from '@/components/generation/ContinueVideoDialog'
import HelperHandoff from '@/components/generation/HelperHandoff'

const ICONS: Record<string, LucideIcon> = {
  Wand2, Pencil, Clapperboard, Scissors, AudioLines, Images, SlidersHorizontal, Film, Package, ScrollText, Puzzle, PencilRuler, Wrench, Archive, Settings,
}

/**
 * Below this viewport width the nav drops its labels and runs icon-only. The
 * top bar's side clusters (the logo; the Load / ComfyUI / Queue groups) take a
 * fixed width, so labelled tabs stop fitting well before the items do —
 * previously they were silently clipped by the nav's own overflow scroll.
 * Measured 2026-12-01 with the Generate / Edit groups and Media Editing unlocked: the labelled row needs ~1805px
 * (1600 overflowed by 105, 1700 by 55). The right side then took 611px at 1920; the captioned groups that
 * replaced it take 573 online, 550 starting and 600 offline (its widest: Offline + Start), so the threshold
 * stays; 22px wider offline already overflowed at 1920. From 1920px the root font-size steps up to 17px (globals.css), which leaves almost no margin: "Start
 * here" then overflows the row, which the nav's safe centring keeps scrollable from its start.
 */
const LABELS_AT = 'min-[1850px]:inline'
/** An icon-only button where the others show labels (same width as LABELS_AT): their height, so every highlight matches, and compact padding. */
const LABEL_HEIGHT_AT = 'min-[1850px]:h-9 min-[1850px]:px-2'

const noSubscribe = () => () => {}

export default function StudioLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  // Inside Raccoon Film Studio's frame (lib/embed.ts): the page alone, without the top bar, the setup offer and the tour.
  const embedded = useSyncExternalStore(noSubscribe, isEmbedded, () => false)
  const router = useRouter()
  const activeCount = useQueueStore((s) =>
    s.jobs.filter((j) => j.status === 'pending' || j.status === 'running').length
  )

  const [queueOpen, setQueueOpen] = useState(false)

  // Film Studio's panel (the frame's parent only) opens a screen in-page, keeping what is not saved (a painted mask,
  // running renders), or the queue, whose button sits in the hidden top bar.
  useEffect(() => {
    if (!embedded) return
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window.parent) return
      const m = embedMessage(e.data)
      if (m && 'queue' in m) setQueueOpen(true)
      else if (m) router.push(m.go)
    }
    window.addEventListener('message', onMessage)
    // Film Studio sends nothing until this says it listens; "ready" carries nothing, so any parent may hear it.
    window.parent.postMessage({ film: 'ready' }, '*')
    return () => window.removeEventListener('message', onMessage)
  }, [embedded, router])

  const unlocked = useAddonStore((s) => s.unlocked)
  const loadAddons = useAddonStore((s) => s.load)
  useEffect(() => { void loadAddons() }, [loadAddons])

  const groups = navGroups(unlocked)
  const guide = guideUrl(pathname)
  // "Start here" stays in the bar until the setup has been finished once; then it lives in Settings.
  const [showStart, setShowStart] = useState(false)
  useEffect(() => {
    const sync = () => setShowStart(!setupDone())
    sync()
    window.addEventListener(SETUP_EVENT, sync)
    return () => window.removeEventListener(SETUP_EVENT, sync)
  }, [])

  return (
    <div className="relative z-10 flex flex-col h-screen text-foreground overflow-hidden">
      {/* Top bar — three-track grid (logo · nav · controls) so the grouped nav
          stays centered and never overlaps the side clusters. Sizing is rem-based
          so it scales with the root font-size on Full HD / 2K / 4K panels. */}
      {!embedded && <header className="embed-chrome relative h-[4.5rem] grid grid-cols-[1fr_minmax(0,auto)_1fr] items-center gap-3 px-5 border-b border-border bg-card/80 backdrop-blur-xl shrink-0">
        {/* Logo (left) — links to the Generate Image page */}
        <Link
          href="/generate"
          aria-label="Raccoon Studio — Generate Image"
          className="flex items-center gap-3 shrink-0 justify-self-start rounded-lg transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Image
            src="/logo-mascot.png"
            alt="Raccoon Studio"
            width={36}
            height={36}
            className="shrink-0 object-contain animate-ember w-9 h-9"
            priority
          />
          {/* The name only where the menu fits beside it: at 1280 px it cut the last button, Settings, in half. */}
          <span className="font-heading font-semibold italic uppercase text-lg hidden min-[1440px]:block tracking-tight leading-none">
            Raccoon{' '}
            <span className="text-primary">Studio</span>
          </span>
        </Link>

        {/* Nav — clustered into visual groups (generate · edit · library · studio · manage) with a
            divider between groups. Centered in the middle grid track; shrinks +
            scrolls horizontally only when truly cramped. Safe centring: a row too long for its track
            scrolls from its first button, where plain centring cut the left end off out of reach
            (1920 px with "Start here" showing: 70 px). */}
        <nav className="flex items-center justify-center-safe gap-1 min-w-0 overflow-x-auto no-scrollbar">
          {showStart && (
            <>
              <BarGroup>
                <NavLink href="/setup" label="Start here" Icon={Rocket} active={pathname === '/setup'} />
              </BarGroup>
              <GroupDivider />
            </>
          )}
          {groups.map((g, gi) => (
            <Fragment key={g.group}>
              {gi > 0 && <GroupDivider />}
              <BarGroup caption={GROUP_CAPTION[g.group]}>
                {/* The add-on store link leads the System group. Labelled for what the page holds rather
                    than a platform: "Add-ons" said nothing to anyone who hadn't found the page, and
                    "Patreon" stopped being the only place a key comes from once DeviantArt joined. */}
                {g.group === 'system' && (
                  <NavLink href="/add-ons" label="Supporters" Icon={Puzzle} active={pathname === '/add-ons'} />
                )}
                {g.items.map((f) => (
                  <NavLink
                    key={f.href}
                    href={f.href}
                    label={f.label}
                    text={f.short}
                    iconOnly={f.iconOnly}
                    Icon={ICONS[f.icon]}
                    active={isNavActive(f, pathname)}
                  />
                ))}
              </BarGroup>
            </Fragment>
          ))}
        </nav>

        {/* Right side, captioned like the nav (owner's pick B, 2026-12-01): Load · ComfyUI (with the Queue) · Help.
            Mockup: https://claude.ai/artifact/EHJkMfAF7cL2XoKH9KdHqd */}
        <div className="flex items-center gap-1 shrink-0 justify-self-end">
          {/* Live CPU / RAM / VRAM (ComfyUI-Crystools) */}
          <BarGroup caption="Load" className="hidden md:flex">
            <SystemMonitor />
          </BarGroup>
          <GroupDivider className="hidden md:block" />

          <BarGroup caption="ComfyUI">
            <ComfyUIStatus />
            <button
              onClick={() => setQueueOpen(true)}
              className={cn(
                'flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors',
                activeCount > 0 ? 'bg-action/10 text-foreground hover:bg-action/15' : 'text-muted-foreground hover:text-foreground',
              )}
              title="Queue & history"
            >
              {activeCount > 0 ? (
                <>
                  <span className="h-[7px] w-[7px] rounded-full bg-action shadow-[0_0_0_3px_rgba(39,186,208,0.2)] animate-pulse" />
                  {activeCount} generating
                </>
              ) : (
                <>
                  <ListOrdered className="h-4 w-4" />
                  Queue
                </>
              )}
            </button>
          </BarGroup>

          {/* The guide for this page, on the Raccoon Portal (lib/portal.ts); a group of its own, owner 2026-12-01 */}
          {guide && (
            <>
              <GroupDivider />
              <BarGroup caption="Help">
                <a
                  href={guide}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Guide for this page"
                  className="flex h-9 w-10 items-center justify-center rounded-lg text-[#ffa64d] transition-colors hover:bg-primary/10"
                  title="The guide for this page, on the Raccoon Portal (log in with Patreon or DeviantArt)"
                >
                  <CircleHelp className="h-[21px] w-[21px]" />
                </a>
              </BarGroup>
            </>
          )}
        </div>
      </header>}

      {/* Page content */}
      <main className="flex-1 overflow-y-auto">{children}</main>

      <QueueProvider />
      <QueuePanel open={queueOpen} onOpenChange={setQueueOpen} />
      {!embedded && <SetupOffer />}
      {!embedded && <GuidedTour />}
      {/* Continue-a-clip dialog: one instance for all three Continue buttons,
          which sit in the video canvas, the video inspector and the gallery
          inspector. Driven by `continueTarget` in the studio store. */}
      <ContinueVideoDialog />
      <HelperHandoff />
      <Toaster richColors position="bottom-right" />
    </div>
  )
}

/**
 * A captioned top-bar group: its name in small capitals set into a bracket that spans its buttons, the ends
 * turned down toward them (owner, 2026-12-01). A spacer as tall as the title row sits below (pb-3 = gap +
 * title), so every group's buttons share the header's centre line. No caption: the empty title row alone.
 */
function BarGroup({ caption, className, children }: { caption?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn('flex flex-col items-stretch gap-0.5 pb-3', className)}>
      {caption ? (
        <div aria-hidden className="flex h-2.5 items-start gap-1.5 px-2">
          {/* min-w-2: a one-button group (Help) is no wider than its title, and would lose its bracket ends. */}
          <span className="mt-[5px] h-[5px] min-w-2 flex-1 rounded-tl-[3px] border-l border-t border-muted-foreground/35" />
          <span className="text-[9.5px] font-semibold uppercase leading-none tracking-[0.2em] text-muted-foreground/80">
            {caption}
          </span>
          <span className="mt-[5px] h-[5px] min-w-2 flex-1 rounded-tr-[3px] border-r border-t border-muted-foreground/35" />
        </div>
      ) : (
        <span aria-hidden className="h-2.5" />
      )}
      <div className="flex items-center justify-center gap-1">{children}</div>
    </div>
  )
}

function GroupDivider({ className }: { className?: string }) {
  return <span aria-hidden className={cn('mx-0.5 h-6 w-px shrink-0 rounded-full bg-border', className)} />
}

/** The orange active pill, shared (via layoutId) by every nav item. */
function ActivePill() {
  return (
    <motion.span
      layoutId="nav-active"
      className="absolute inset-0 rounded-lg bg-gradient-to-b from-[#ffa64d] to-[#f5811e] shadow-[0_6px_18px_-6px_rgba(245,129,30,0.42)]"
      transition={{ type: 'spring', stiffness: 380, damping: 32 }}
    />
  )
}

const navItemClass = (active: boolean) =>
  cn(
    // Icon-only below 1850 px (LABELS_AT): compact squares there; labelled buttons get their room back above it.
    'relative flex items-center gap-2 rounded-lg px-2 min-[1850px]:px-3 py-2 text-sm font-medium transition-colors',
    active ? 'text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
  )

/** A single top-bar nav item: animated active pill + icon + label, with
 *  high-res scaling. Shared by registry features and the Add-ons store link.
 *  `text` is a group's short name ("Image" under Generate); `iconOnly` shows the icon alone
 *  (the System pages); `label`, the full name, stays the title and aria-label. */
function NavLink({
  href, label, text, iconOnly, Icon, active,
}: { href: string; label: string; text?: string; iconOnly?: boolean; Icon?: LucideIcon; active: boolean }) {
  return (
    // data-tour: what the guided tour rings when it talks about this menu. Keyed
    // by route so nothing has to be listed twice — anything else worth pointing
    // at just carries the same attribute with the same route.
    <Link href={href} data-tour={href} title={label} aria-label={label} className={cn(navItemClass(active), iconOnly && LABEL_HEIGHT_AT)}>
      {active && <ActivePill />}
      {Icon && <Icon className="relative h-4 w-4 shrink-0" />}
      {!iconOnly && <span className={cn('relative hidden whitespace-nowrap', LABELS_AT)}>{text ?? label}</span>}
    </Link>
  )
}
