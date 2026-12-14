import { themeImageUrl, type CustomTheme } from '../types/customTheme'
import { themeColorChannels } from './themeInterpolation'

export function resolveWallpaper(custom: CustomTheme | undefined, light: boolean) {
  const photo = custom?.photo
  const x = photo?.x ?? 50, y = photo?.y ?? 50
  const opacity = photo?.enabled ? (100 - photo.transparency) / 100 : 0
  const url = opacity && custom ? themeImageUrl(custom.imageHash) : null
  const styles = {
    '--theme-photo-image': url ? `url("${url}")` : 'none',
    '--theme-photo-blur': (photo?.blur ?? 0) + 'px',
    '--theme-photo-darken': String((photo?.darken ?? 0) / 100),
    '--theme-photo-scrim': light ? '255 255 255' : '0 0 0',
    '--theme-photo-saturation': String((photo?.saturation ?? 100) / 100),
    '--theme-photo-brightness': String((photo?.brightness ?? 100) / 100),
    '--theme-photo-invert': photo?.invert ? '1' : '0',
    '--theme-photo-flip-x': photo?.flipX ? '-1' : '1',
    '--theme-photo-flip-y': photo?.flipY ? '-1' : '1',
    '--theme-video-fit': photo?.fill === 'stretch' ? 'fill' : photo?.fill ?? 'cover',
    '--theme-photo-size': photo?.fill === 'stretch' ? '100% 100%' : photo?.fill ?? 'cover',
    '--theme-photo-scale': String((photo?.scale ?? 100) / 100),
    '--theme-photo-position': `${x}% ${y}%`,
    '--theme-photo-source-position': `${photo?.flipX ? 100 - x : x}% ${photo?.flipY ? 100 - y : y}%`,
  }
  return { url, styles, opacity, light, darken: (photo?.darken ?? 0) / 100, key: JSON.stringify(styles) }
}

type Wallpaper = ReturnType<typeof resolveWallpaper>
type Layer = { element: HTMLElement; key: string; url: string | null; weight: number; range: number[][] }

function sceneRange(photo: Wallpaper | undefined, color: string) {
  const base = themeColorChannels(color).slice(0, 3)
  if (!photo?.url) return [base, base]
  // The scrim and darkening bound the brightness even where the image is transparent.
  const scrim = photo.light ? 255 * .66 : 0
  const minimum = base.map(value => value * (1 - photo.opacity) + photo.opacity * scrim)
  const maximum = minimum.map(value => value + 255 * .34 * (1 - photo.darken) * photo.opacity)
  return [minimum, maximum]
}

export class ThemeWallpaper {
  private current?: Wallpaper
  private layers: Layer[] = []
  private loading = new Map<string, Promise<boolean>>()

  predecode(next: Wallpaper) {
    if (!next.url || this.current?.url === next.url || this.layers.some(layer => layer.url === next.url)) return
    const url = next.url
    const pending = this.loading.get(url)
    if (pending) return pending
    const image = new Image()
    image.src = url
    const decoded = image.decode().then(() => true, () => false).finally(() => this.loading.delete(url))
    this.loading.set(url, decoded)
    return decoded
  }

  crossfade(root: HTMLElement, next: Wallpaper, fromBg: string, toBg: string) {
    const blending = root.hasAttribute('data-theme-photo-blending')
    if (!blending && this.current?.url === next.url &&
        (!next.url || (this.current.key === next.key && this.current.opacity === next.opacity))) return
    const wallpaper = root.querySelector<HTMLElement>('#lumen-wallpaper')
    if (!wallpaper) return

    for (const layer of this.layers.filter(layer => layer.weight < .0001)) layer.element.remove()
    this.layers = this.layers.filter(layer => layer.element.isConnected)
    if (!this.layers.length) this.addLayer(wallpaper, this.current, fromBg, 1)
    const target = this.layers.find(layer => layer.key === this.sceneKey(next, toBg)) ?? this.addLayer(wallpaper, next, toBg, 0)
    const total = this.layers.reduce((sum, layer) => sum + layer.weight, 0)
    const from = this.layers.map(layer => layer.weight / total)
    root.setAttribute('data-theme-photo-blending', '')

    return (progress: number) => {
      // Fade complete scenes so photo opacity never multiplies an already interpolated background.
      // Convert their weights to source-over opacity, including when a fade was interrupted.
      let remaining = 1
      for (let i = this.layers.length - 1; i >= 0; i--) {
        const layer = this.layers[i]!
        const weight = from[i]! * (1 - progress) + (layer === target ? progress : 0)
        layer.element.style.opacity = String(remaining > 0 ? Math.min(1, weight / remaining) : 0)
        layer.weight = weight
        remaining -= weight
      }
    }
  }

  backdropRange(bg: string) {
    if (!this.layers.length) return sceneRange(this.current, bg)
    return [0, 1].map(bound => [0, 1, 2].map(channel =>
      this.layers.reduce((sum, layer) => sum + layer.range[bound]![channel]! * layer.weight, 0)))
  }

  commit(root: HTMLElement, next: Wallpaper) {
    this.current = next
    for (const [name, value] of Object.entries(next.styles)) root.style.setProperty(name, value)
    root.style.setProperty('--theme-photo-opacity', String(next.opacity))
    root.toggleAttribute('data-theme-photo', Boolean(next.url))
    root.removeAttribute('data-theme-photo-blending')
    for (const layer of this.layers) layer.element.remove()
    this.layers = []
  }

  private sceneKey(photo: Wallpaper | undefined, bg: string) {
    return JSON.stringify([bg, photo?.key, photo?.opacity])
  }

  private addLayer(wallpaper: HTMLElement, photo: Wallpaper | undefined, bg: string, weight: number) {
    const element = document.createElement('div')
    element.className = 'theme-wallpaper-layer'
    element.setAttribute('aria-hidden', 'true')
    element.style.backgroundColor = bg
    if (photo?.url) {
      const picture = wallpaper.cloneNode(false) as HTMLElement
      const layer = document.createElement('span')
      layer.className = 'theme-wallpaper-image'
      picture.append(layer)
      picture.removeAttribute('id')
      for (const [name, value] of Object.entries(photo.styles)) picture.style.setProperty(name, value)
      picture.style.setProperty('--theme-photo-opacity', String(photo.opacity))
      element.append(picture)
    }
    const previous = this.layers.at(-1)?.element ?? wallpaper
    previous.after(element)
    const layer: Layer = { element, key: this.sceneKey(photo, bg), url: photo?.url ?? null, weight, range: sceneRange(photo, bg) }
    this.layers.push(layer)
    return layer
  }
}
