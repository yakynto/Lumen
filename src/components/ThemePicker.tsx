import { AudioLines, Check, Disc3, FolderClosed, Heart, House, Play, Search, SkipBack, SkipForward } from 'lucide-react'
import { usePreferences } from '../store/preferences'
import { ThemeManager } from '../themes/ThemeManager'
import { ThemeRegistry } from '../themes/ThemeRegistry'
import { useTheme } from '../themes/ThemeProvider'

export function ThemePicker({ label, select }: { label: string; select: (id: string) => void }) {
  const selected = useTheme()
  const accent = usePreferences(state => state.accent)
  const background = usePreferences(state => state.background)
  return <fieldset className="theme-picker">
    <legend>{label}</legend>
    <div className="theme-options">
      {ThemeRegistry.list.map(({ id, name }) => {
        const { tokens } = ThemeManager.resolve({ theme: id, accent, background })
        return <label className="theme-option" key={id}>
        <input type="radio" name="lumen-theme" value={id} checked={selected.id === id} onChange={() => select(id)} />
        <span className="theme-card">
          <span className="theme-thumbnail" aria-hidden="true" style={Object.fromEntries(ThemeManager.variables(tokens))}>
            <span className="theme-thumbnail-window">
              <span className="theme-thumbnail-title"><AudioLines /><b>Lumen</b><span><Search /></span></span>
              <span className="theme-thumbnail-sidebar"><span><House /></span><Search /><Heart /><FolderClosed /></span>
              <span className="theme-thumbnail-content">
                <span className="theme-thumbnail-wave"><AudioLines /><b>Lumen Wave</b><i><Play /></i></span>
                <span className="theme-thumbnail-library">
                  {[0, 1, 2].map(index => <span key={index}><Disc3 /><i /></span>)}
                </span>
              </span>
              <span className="theme-thumbnail-player">
                <Disc3 /><span><SkipBack /><i><Play /></i><SkipForward /></span>
                <span className="theme-thumbnail-progress" />
              </span>
            </span>
          </span>
          <span className="theme-card-name">{name}<Check size={14} aria-hidden="true" /></span>
          <span className="theme-swatches" aria-hidden="true">
            {[tokens.bg, tokens.panel, tokens.hover, tokens.accent, tokens.text].map((color, index) =>
              <i key={index} style={{ backgroundColor: color }} />)}
          </span>
        </span>
        </label>
      })}
    </div>
  </fieldset>
}
