import { Check } from 'lucide-react'
import type { CSSProperties } from 'react'
import { ThemeRegistry } from '../themes/ThemeRegistry'
import { useTheme } from '../themes/ThemeProvider'

export function ThemePicker({ label, select }: { label: string; select: (id: string) => void }) {
  const selected = useTheme()
  return <fieldset className="theme-picker">
    <legend>{label}</legend>
    <div className="theme-options">
      {ThemeRegistry.list.map(({ id, name, tokens }) => <label className="theme-option" key={id}>
        <input type="radio" name="lumen-theme" value={id} checked={selected.id === id} onChange={() => select(id)} />
        <span className="theme-card">
          <span className="theme-thumbnail" aria-hidden="true" style={{
            '--preview-bg': tokens.bg, '--preview-titlebar': tokens.titlebar, '--preview-panel': tokens.panel,
            '--preview-player': tokens.player, '--preview-card': tokens.card, '--preview-text': tokens.text,
            '--preview-accent': tokens.accent,
          } as CSSProperties}>
            <span className="theme-thumbnail-title" /><span className="theme-thumbnail-sidebar"><i /><i /><i /></span>
            <span className="theme-thumbnail-content"><i /><i /><i /></span><span className="theme-thumbnail-player"><i /></span>
          </span>
          <span className="theme-card-name">{name}<Check size={14} aria-hidden="true" /></span>
          <span className="theme-swatches" aria-hidden="true">
            {[tokens.bg, tokens.panel, tokens.card, tokens.accent, tokens.text].map((color, index) =>
              <i key={index} style={{ backgroundColor: color }} />)}
          </span>
        </span>
      </label>)}
    </div>
  </fieldset>
}
