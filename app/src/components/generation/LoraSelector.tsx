'use client'

import { useEffect, useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { useEngineReady } from '@/lib/comfyui/engine-ready'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { loraIsMissing, visibleForFamily, type LoraFamily } from '@/lib/models/lora-family'
import { comboOptions } from '@/lib/models/installed'

interface Props {
  label: string
  value: string
  strength: number
  onChange: (lora: string, strength: number) => void
  onRemove?: () => void
  /**
   * Base-model family of the workflow this picker belongs to. When set, LoRAs
   * known to belong to a *different* family drop to a greyed "Other models"
   * group at the bottom — ComfyUI skips their weights on this model (logged as
   * `NOT LOADED`, the render itself succeeds), so they are still selectable:
   * the family is read off a heuristic header fingerprint, and hiding them
   * outright left a misread with no recourse. LoRAs whose architecture we
   * can't identify are listed normally, so nothing silently disappears.
   */
  family?: LoraFamily
}

export default function LoraSelector({ label, value, strength, onChange, onRemove, family }: Props) {
  const [loras, setLoras] = useState<string[]>([])
  const [lorasLoaded, setLorasLoaded] = useState(false)
  const [families, setFamilies] = useState<Record<string, LoraFamily | null>>({})

  // `lorasLoaded` separates "ComfyUI said there are none" from "ComfyUI has not
  // answered", which the stale-selection guard below cannot infer from an empty
  // list — an install with zero LoRAs reports exactly that.
  const engineReady = useEngineReady()
  useEffect(() => {
    if (!engineReady) return
    fetch('/api/comfyui/object_info/LoraLoader')
      .then((r) => r.json())
      .then((d) => {
        setLoras(comboOptions(d, 'LoraLoader', 'lora_name'))
        setLorasLoaded(true)
      })
      .catch(() => {
        // Fallback: try Lora Loader Stack
        fetch('/api/comfyui/object_info')
          .then(r => r.json())
          .then(d => {
            setLoras(comboOptions(d, 'LoraLoader', 'lora_name'))
            setLorasLoaded(true)
          })
          .catch(() => {})
      })
  }, [engineReady])

  // Architecture read from each LoRA's own safetensors header. Failure leaves the
  // map empty, which shows every LoRA — the pre-filtering behaviour.
  useEffect(() => {
    fetch('/api/models/lora-arch')
      .then((r) => r.json())
      .then((d) => { if (d?.families) setFamilies(d.families) })
      .catch(() => {})
  }, [])

  const visible = useMemo(
    () => visibleForFamily(loras, families, family, value),
    [loras, families, family, value],
  )
  const others = useMemo(() => loras.filter((l) => !visible.includes(l)), [loras, visible])

  // Selections outlive the file they name: they persist across reloads and ride
  // in on gallery "Send to Generate" links. Drop one the moment ComfyUI's own
  // list proves it is gone, rather than forwarding a name that fails validation
  // mid-job. Every entry path routes through this picker, so this is the one
  // guard needed. Self-limiting: clearing sets value to '', which no-ops here.
  useEffect(() => {
    if (loraIsMissing(value, loras, lorasLoaded)) onChange('', strength)
  }, [value, loras, lorasLoaded, strength, onChange])

  const active = Boolean(value)

  return (
    <div
      className={`flex items-center gap-2 rounded-lg border p-1.5 transition-colors ${
        active ? 'border-primary/30 bg-primary/5' : 'border-border bg-muted/20'
      }`}
    >
      <span className="w-12 shrink-0 pl-1 text-xs font-medium text-muted-foreground">{label}</span>

      {/* min-w-0 lets the trigger truncate long names instead of overflowing
          into the strength field */}
      <div className="min-w-0 flex-1">
        <Select value={value || 'none'} onValueChange={(v) => onChange((v ?? '') === 'none' ? '' : (v ?? ''), strength)}>
          <SelectTrigger className="h-8 w-full text-sm">
            <SelectValue placeholder="None" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">None</SelectItem>
            {visible.map((l) => (
              <SelectItem key={l} value={l}>{l.replace('.safetensors', '')}</SelectItem>
            ))}
            {others.length > 0 && (
              <SelectGroup>
                <SelectLabel>Other models — skipped on this one</SelectLabel>
                {others.map((l) => (
                  <SelectItem
                    key={l}
                    value={l}
                    className="opacity-50"
                    title={`Built for ${families[l.replace(/\\/g, '/')]?.toUpperCase()} — ComfyUI loads nothing from it here`}
                  >
                    {l.replace('.safetensors', '')}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
          </SelectContent>
        </Select>
      </div>

      {/* Strength stepper — only once a LoRA is chosen */}
      {active && (
        <div className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-input bg-background pl-2 pr-1">
          <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Str</span>
          <input
            type="number"
            step="0.05"
            min="0"
            max="2"
            value={strength}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange(value, Number(e.target.value))}
            className="w-11 bg-transparent text-right text-sm font-mono tabular-nums outline-none"
            aria-label={`${label} strength`}
          />
        </div>
      )}

      {onRemove && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
          onClick={onRemove}
          aria-label={`Remove ${label}`}
          title={`Remove ${label}`}
        >
          <X className="h-4 w-4" />
        </Button>
      )}
    </div>
  )
}
