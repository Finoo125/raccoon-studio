/** A keyboard event, reduced to what the Edit canvas's shortcuts look at (testable without a DOM). */
export interface KeyLike {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey?: boolean
  target: { tagName?: string; role?: string | null; editable?: boolean } | null
}

export const TYPING = new Set(['INPUT', 'TEXTAREA', 'SELECT'])
const PRESSABLE_TAGS = new Set(['BUTTON', 'A', 'SUMMARY'])
const PRESSABLE_ROLES = new Set(['button', 'switch', 'checkbox', 'radio', 'tab', 'option', 'menuitem', 'slider', 'link'])

/**
 * Whether an Edit canvas shortcut may act on this key: never while typing, never
 * with Ctrl/Cmd/Alt (Ctrl+Enter is Generate, Ctrl+C is copy), never behind an open
 * dialog, and Space/Enter never steal a focused button or switch.
 */
export function canvasShortcut(e: KeyLike, modalOpen: boolean): boolean {
  if (modalOpen || e.ctrlKey || e.metaKey || e.altKey) return false
  const t = e.target
  if (t?.editable || (t?.tagName && TYPING.has(t.tagName))) return false
  if ((e.key === ' ' || e.key === 'Enter') && t && ((t.tagName && PRESSABLE_TAGS.has(t.tagName)) || (t.role && PRESSABLE_ROLES.has(t.role)))) return false
  return true
}

/** The DOM side: an event as a KeyLike. */
export function keyLike(e: KeyboardEvent): KeyLike {
  const el = e.target instanceof HTMLElement ? e.target : null
  return {
    key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey,
    target: el && { tagName: el.tagName, role: el.getAttribute('role'), editable: el.isContentEditable },
  }
}

/** Whether a dialog is open over the page. */
export const modalOpen = (): boolean =>
  document.querySelector('[aria-modal="true"], [role="dialog"], [role="alertdialog"]') !== null

export function domShortcut(e: KeyboardEvent): boolean {
  return canvasShortcut(keyLike(e), modalOpen())
}
