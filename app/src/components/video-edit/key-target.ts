/** Input types that take typed keys. */
const TYPED = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number'])

/** What the rule reads off a key's target (an element, or the page itself, which has no tag). */
export type KeyTarget = { tagName?: unknown; type?: string; isContentEditable?: boolean; closest?(selector: string): unknown }

/**
 * Whether a key belongs to the focused control rather than the editor. Typed fields keep every key. A switch, slider or
 * colour picker keeps its plain keys (Space toggles, arrows slide) but leaves Ctrl/Cmd shortcuts to the editor: a switch
 * clicked in the inspector keeps the focus, and Ctrl+Z did nothing until something else was clicked (part 7). Inside a
 * dialog every key stays there (Delete in the Export dialog must not delete a clip behind it).
 */
export function keyStaysInControl(t: KeyTarget | null, ctrl: boolean): boolean {
  if (!t || typeof t.tagName !== 'string') return false
  if (t.closest?.('[role="dialog"], [role="alertdialog"]')) return true
  if (t.tagName === 'INPUT') return TYPED.has(t.type ?? 'text') || !ctrl
  return t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || !!t.isContentEditable
}
