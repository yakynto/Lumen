import { WebContentsView } from 'electron'
import type { RecommendationCache } from '../recommendations/RecommendationCache'
import { day } from '../recommendations/RegionalTrendingService'
import { embedUrl } from '../providers/soundcloud/links'
import { trackKey, type Track } from '../types/track'

export const chartProbeURL = 'lumen://probe/index.html'
export const chartProbeCsp = "default-src 'none'; script-src https://w.soundcloud.com/player/api.js; frame-src https://w.soundcloud.com/player/; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
type Status = 'playable' | 'blocked' | 'error' | 'unknown'

async function probe(url: string, id: string, durationMs: number, signal: AbortSignal): Promise<Status> {
  const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false,
    webSecurity: true, webviewTag: false, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } })
  const contents = view.webContents
  contents.setAudioMuted(true)
  contents.on('will-navigate', event => event.preventDefault())
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const close = () => { if (!contents.isDestroyed()) contents.close() }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(7500)])
  let cancel: () => void = () => {}
  try {
    deadline.throwIfAborted()
    const timeout = new Promise<Status>(resolve => {
      cancel = () => resolve('unknown')
      deadline.addEventListener('abort', cancel, { once: true })
    })
    const check = contents.loadURL(chartProbeURL).then(() => contents.executeJavaScript(`new Promise(resolve => {
      if (!window.SC?.Widget) { resolve('unknown'); return }
      const frame = document.createElement('iframe')
      frame.allow = 'autoplay'
      frame.src = ${JSON.stringify(url)}
      document.body.append(frame)
      const widget = SC.Widget(frame)
      const events = SC.Widget.Events
      let verified = false
      widget.bind(events.ERROR, () => resolve('error'))
      widget.bind(events.READY, () => widget.getCurrentSound(sound => {
        if (!sound) { resolve('error'); return }
        if (sound.id == null) { resolve('unknown'); return }
        if (String(sound.id) !== ${JSON.stringify(id)} || sound.streamable === false ||
            ['SNIP', 'BLOCK'].includes(sound.policy) || ['blocked', 'preview'].includes(sound.access)) {
          resolve('blocked'); return
        }
        widget.getDuration(duration => {
          if (!Number.isFinite(duration) || duration <= 0) { resolve('unknown'); return }
          if (Math.abs(duration - ${durationMs}) > Math.min(8000, ${durationMs} * 0.05)) {
            resolve('blocked'); return
          }
          verified = true
          widget.setVolume(0)
          widget.play()
        })
      }))
      widget.bind(events.PLAY_PROGRESS, data => {
        if (!verified || !Number.isFinite(data?.currentPosition) || data.currentPosition < 250) return
        widget.pause()
        resolve('playable')
      })
    })`))
    return await Promise.race([check, timeout])
  } catch { return 'unknown' }
  finally { deadline.removeEventListener('abort', cancel); close() }
}

export function chartPlaybackAvailability(cache: RecommendationCache,
  embeddable: (track: Track, signal?: AbortSignal) => Promise<boolean>) {
  return async (track: Track, signal?: AbortSignal): Promise<Status> => {
    if (track.metadata.recommendationPlayable === false || !Number.isSafeInteger(track.durationMs) || !track.durationMs) return 'blocked'
    let url: URL
    try { url = new URL(embedUrl(String(track.metadata.permalink))) } catch { return 'blocked' }
    url.searchParams.set('single_active', 'false')
    const key = trackKey(track)
    const failure = cache.read<boolean>('check:playback:' + key)
    const now = Date.now()
    if (failure && now - failure.at < 30 * 60_000) return 'error'
    const cacheKey = 'check:chart-widget:' + key
    const previous = cache.read<{ url: string; status: Status }>(cacheKey)
    const status = previous?.value.url === url.href && (!failure || previous.at > failure.at) ? previous.value.status : null
    if (previous && status && now - previous.at < (status === 'error' ? 30 * 60_000 : day)) return status
    if (!signal || signal.aborted) {
      return status === 'playable' && previous && now - previous.at < 3 * day ? status : 'unknown'
    }
    if (!await embeddable(track, signal)) {
      const embed = cache.read<{ permalink: string; playable: boolean }>('check:embed:' + key)
      return embed?.value.playable === false && now - embed.at < day &&
        embed.value.permalink === url.searchParams.get('url') ? 'blocked' : 'unknown'
    }
    const checked = await probe(url.href, track.trackId, track.durationMs, signal)
    if (!signal.aborted && checked !== 'unknown') cache.write(cacheKey, { url: url.href, status: checked })
    return checked
  }
}
