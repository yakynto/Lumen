import { useState, type CSSProperties, type ReactNode } from 'react'
import { RotateCcw } from 'lucide-react'

export function SettingRange({ label, value, min, max, initial, unit = '%', disabled, change, en = false }: {
  label: string; value: number; min: number; max: number; initial: number; unit?: string;
  disabled?: boolean; change: (value: number) => void; en?: boolean
}) {
  const [draft, setDraft] = useState<string>()
  const commit = () => {
    if (draft?.trim() && Number.isFinite(Number(draft))) {
      const next = Math.min(max, Math.max(min, Math.round(Number(draft))))
      if (next !== value) change(next)
    }
    setDraft(undefined)
  }
  const reset = (en ? 'Reset' : 'Сбросить') + ' · ' + label
  return <div className="settings-row setting-range-row"><strong>{label}</strong>
    <span className="settings-range">
      <input type="range" min={min} max={max} value={value} aria-label={label} aria-valuetext={value + unit} disabled={disabled}
        style={{ '--range-fill': (value - min) / (max - min) * 100 + '%' } as CSSProperties}
        onChange={event => change(Number(event.currentTarget.value))} />
      <input className="select setting-number" type="number" min={min} max={max} value={draft ?? value} disabled={disabled}
        aria-label={label + ' · ' + (en ? 'value' : 'значение')} onChange={event => setDraft(event.currentTarget.value)}
        onBlur={commit} onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setDraft(undefined) }
        }} />
      <span className="setting-unit" aria-hidden="true">{unit}</span><output hidden>{value + unit}</output>
      <button type="button" className="icon-button setting-reset" title={reset} aria-label={reset}
        disabled={disabled || value === initial} onClick={() => change(initial)}><RotateCcw size={13} /></button>
    </span>
  </div>
}

export function SettingsSubsection({ title, description, children, expanded = true }: {
  title: string; description?: string; children: ReactNode; expanded?: boolean
}) {
  return <details className="settings-subsection" open={expanded}><summary>{title}</summary>
    {description && <p className="settings-note">{description}</p>}{children}
  </details>
}
