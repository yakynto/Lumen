import { videoWallpaper } from './VideoWallpaper'
import { motion } from './MotionController'
import { ThemeManager } from '../themes/ThemeManager'
import { defaultThemeId } from '../themes/ThemeRegistry'
import { rgbLuminance } from '../themes/photoPalette'
import type { CustomTheme } from '../types/customTheme'
import { surfaceInterpolator, themeColorChannels, themeInterpolator, withOpacity } from './themeInterpolation'
import { resolveWallpaper, ThemeWallpaper } from './ThemeWallpaper'

type Palette = Record<string, string>
type Timing = { duration: number; easing: string }

function appearance(preference: Parameters<typeof ThemeManager.resolve>[0], preview?: CustomTheme | null) {
  const { definition, tokens, custom } = ThemeManager.resolve(preference, preview)
  // Resolve the default accent aliases against the target, before starting to animate the accent itself.
  const active = themeInterpolator(tokens.accent, '#ffffff')(.28)
  const palette: Palette = Object.fromEntries(ThemeManager.variables(tokens)
    .map(([name, value]) => [name, value.includes('var(--accent)') ? active : value]))
  const bundledDefault = definition.id === defaultThemeId
  const transparency = custom?.photo.panels ?? 0
  const panel = (value: string) => withOpacity(value, 1 - transparency / 100)
  const trackCard = custom ? panel(tokens.card) : themeInterpolator(tokens.card, tokens.bg)(.38)
  const coverAction = withOpacity(tokens['cover-action'], custom ? 1 : .8627)
  const surfaces: Palette = {
    '--theme-surface-fill': panel(tokens.surface),
    '--theme-titlebar-fill': panel(tokens.titlebar),
    '--theme-panel-fill': panel(tokens.panel),
    '--theme-player-fill': panel(tokens.player),
    '--theme-search-results-fill': panel(tokens['search-results']),
    '--theme-resume-start': panel(tokens['resume-start']),
    '--theme-resume-end': panel(tokens.surface),
    '--media-hover': panel(tokens.hover),
    '--media-selected': panel(tokens['selected-surface']),
    '--media-track-fill': trackCard,
    '--media-track-focus': custom ? panel(tokens.hover) : trackCard,
    '--media-playlist-fill': panel(tokens.card),
    '--media-playlist-focus': custom ? panel(tokens.hover) : tokens.card,
    '--media-playlist-inner-hover': custom ? withOpacity(tokens.hover, 0) : tokens.hover,
    '--media-cover-fill': custom ? panel(tokens.card) : withOpacity(tokens.card, 0),
    '--media-cover-hover': custom ? panel(tokens.hover) : withOpacity(tokens.hover, 0),
    '--media-cover-selected': custom ? panel(tokens['selected-surface']) : withOpacity(tokens['selected-surface'], 0),
    '--media-action-text': custom ? tokens.icon : tokens.text,
    '--media-action-fill': coverAction,
    '--media-action-hover': custom ? tokens['cover-action-soft'] : tokens.hover,
  }
  Object.assign(palette, surfaces, { '--theme-panel-transparency': transparency + '%' })
  palette['--theme-card-focus-offset'] = custom ? '-2px' : '2px'
  palette['--search-list-like'] = bundledDefault ? palette['--accent']! : palette['--like']!
  palette['--theme-placeholder-current'] = bundledDefault ? '50%' : '0%'
  palette['--theme-placeholder-muted'] = bundledDefault ? '0%' : '100%'
  const wallpaper = resolveWallpaper(custom, definition.scheme === 'light')
  const key = JSON.stringify([definition.id, definition.scheme, palette, wallpaper, custom?.video])
  return { definition, palette, wallpaper, surfaces, key, custom: Boolean(custom), source: custom }
}

const textSurfaces = [
  ['--text', '--theme-surface-fill'], ['--text', '--theme-panel-fill'], ['--text', '--theme-player-fill'],
  ['--text', '--media-playlist-fill'], ['--text', '--media-track-fill'], ['--text', '--theme-resume-start'],
  ['--text', '--theme-resume-end'], ['--text', '--dialog'],
  ['--muted', '--theme-panel-fill'], ['--muted', '--theme-titlebar-fill'], ['--muted', '--theme-player-fill'],
  ['--play-ink', '--play'], ['--primary-ink', '--primary'], ['--full-play-ink', '--full-play'],
] as const

function textHalo(palette: Palette, backdrop: readonly number[][]) {
  let strength = 0
  const levels = new Map<string, number>()
  const level = (token: string) => {
    let value = levels.get(token)
    if (value === undefined) {
      value = rgbLuminance(themeColorChannels(palette[token]!))
      levels.set(token, value)
    }
    return value
  }
  for (const [ink, surface] of [['--text', null], ...textSurfaces] as const) {
    const text = level(ink)
    const fill = surface ? themeColorChannels(palette[surface]!) : [0, 0, 0, 0]
    const alpha = fill[3]! / 255
    const range = backdrop.map(background => rgbLuminance(background.map((value, i) => value * (1 - alpha) + fill[i]! * alpha)))
    const bg = Math.max(range[0]!, Math.min(text, range[1]!))
    const ratio = (Math.max(text, bg) + .05) / (Math.min(text, bg) + .05)
    if (Number.isFinite(ratio)) strength = Math.max(strength, Math.min(1, (4.5 - ratio) / 1.8))
  }
  return strength
}

class ThemeTransition {
  private readonly wallpaper = new ThemeWallpaper()
  private displayed?: Palette
  private key?: string
  private frame = 0
  private revision = 0
  private changing = false
  private halo = 0
  private caption?: string
  private sentCaption?: string
  private sendingCaption = false

  apply(root: HTMLElement, preference: Parameters<typeof ThemeManager.resolve>[0], timing: Timing, preview?: CustomTheme | null, sample = false) {
    const target = appearance(preference, preview)
    const source = target.source
    const media = source?.photo.enabled && target.wallpaper.url ? source.video : undefined
    if (!sample) {
      videoWallpaper.configure(media, !!preview, media?.dynamic && source && source.colors?.mode !== 'manual' ? color => {
        if (this.changing || this.key !== target.key) return
        const { palette: _palette, ...frame } = source
        const inverse = '#' + (0xffffff ^ parseInt(color.slice(1), 16)).toString(16).padStart(6, '0')
        // Hold the original lightness so cuts cannot flip the interface between light and dark.
        const next = { ...frame, dominant: color, inverted: { dominant: inverse, lightness: source.inverted?.lightness ?? 50 } }
        const timing = motion.themeTiming()
        if (timing.duration) this.apply(root, preference, { ...timing, duration: Math.min(1600, timing.duration * 4) }, next, true)
      } : undefined)
    }
    if (!sample && this.key === target.key && (!this.changing || timing.duration > 0)) return
    if (!sample) this.key = target.key
    const revision = ++this.revision
    cancelAnimationFrame(this.frame)
    this.changing = true
    root.setAttribute('data-theme-changing', '')

    const commit = () => {
      this.paint(root, target.palette, 0)
      this.wallpaper.commit(root, target.wallpaper)
      root.style.colorScheme = target.definition.scheme
      root.dataset.theme = target.definition.id
      root.toggleAttribute('data-custom-theme', target.custom)
      this.changing = false
      // Keep local color transitions suppressed until the final palette has painted.
      this.frame = requestAnimationFrame(() => {
        this.frame = requestAnimationFrame(() => root.removeAttribute('data-theme-changing'))
      })
    }
    const from = this.displayed
    if (!from) {
      commit()
      return
    }

    const start = () => {
      if (!timing.duration) {
        commit()
        return
      }
      const fade = this.wallpaper.crossfade(root, target.wallpaper, from['--bg']!, target.palette['--bg']!)
      const changes = Object.entries(target.palette).flatMap(([name, value]) =>
        from[name] === value ? [] : [[name, (name in target.surfaces ? surfaceInterpolator : themeInterpolator)(from[name]!, value)] as const])
      if (!fade && !changes.length) {
        commit()
        return
      }
      fade?.(0)
      const previousHalo = this.halo
      // Use the browser's easing implementation as a clock without attaching a CSS animation to any element.
      const effect = new KeyframeEffect(null, [], { ...timing, fill: 'both' })
      const clock = new Animation(effect, null)
      let startedAt: number | undefined
      let lastPaint = -Infinity
      const tick = (now: number) => {
        startedAt ??= now
        const elapsed = now - startedAt
        if (elapsed >= timing.duration) {
          commit()
          return
        }
        // Slow background color changes need fewer style invalidations than a user-triggered theme switch.
        if (sample && now - lastPaint < 50) {
          this.frame = requestAnimationFrame(tick)
          return
        }
        lastPaint = now
        clock.currentTime = elapsed
        const progress = effect.getComputedTiming().progress!
        const palette = { ...from }
        for (const [name, interpolate] of changes) palette[name] = interpolate(progress)
        fade?.(progress)
        // Check the composited backdrop underneath translucent surfaces as well as solid fills.
        const halo = Math.max(previousHalo * (1 - progress),
          Math.min(1, progress * 10, (1 - progress) * 10) * textHalo(palette, this.wallpaper.backdropRange(palette['--bg']!)))
        this.paint(root, palette, halo)
        this.frame = requestAnimationFrame(tick)
      }
      this.frame = requestAnimationFrame(tick)
    }

    const decoding = preview ? undefined : this.wallpaper.predecode(target.wallpaper)
    if (decoding) void decoding.then(ready => {
      if (revision !== this.revision) return
      if (!ready) target.wallpaper = resolveWallpaper(undefined, target.definition.scheme === 'light')
      start()
    })
    else start()
  }

  private paint(root: HTMLElement, palette: Palette, halo: number) {
    for (const [name, value] of Object.entries(palette)) {
      if (this.displayed?.[name] !== value) {
        // Keep RGB for retargeting invisible surfaces while preserving their canonical CSS value.
        root.style.setProperty(name, /^rgb\([\d. ]+ \/ 0\.00000\)$/.test(value) ? 'transparent' : value)
      }
    }
    if (this.halo !== halo) {
      root.style.setProperty('--theme-text-halo', halo.toFixed(3))
      root.toggleAttribute('data-theme-contrast', halo > .001)
    }
    this.displayed = palette
    this.halo = halo
    if (!/^#[a-f0-9]{6}$/i.test(palette['--text']!)) return
    this.caption = palette['--text']!
    this.sendCaption()
  }

  private sendCaption() {
    if (this.sendingCaption || !this.caption || this.caption === this.sentCaption) return
    this.sentCaption = this.caption
    this.sendingCaption = true
    // Keep at most one native update in flight. Its successor always uses the latest painted frame.
    void window.lumen.previewCaptionColor(this.caption).catch(error => console.error('Caption color:', error)).finally(() => {
      this.sendingCaption = false
      this.sendCaption()
    })
  }
}

export const themeTransition = new ThemeTransition()
