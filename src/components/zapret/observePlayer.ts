import { currentTrack } from '../../playback/PlaybackEngine'
import { WidgetFrame } from '../../providers/soundcloud/WidgetFrame'
import { providerEnabled } from '../../store/preferences'
import { playback } from '../../store/usePlayback'
import type { CheckStatus, PlayerObservation } from '../../types/zapret'

export async function observePlayer(): Promise<PlayerObservation> {
  const start = performance.now()
  const before = playback.state()
  if (!providerEnabled('soundcloud')) return { widget: 'unknown', playback: 'unknown', elapsed: 0 }
  const frame = new WidgetFrame()
  const widget = await new Promise<CheckStatus>(resolve => {
    function finish(status: CheckStatus) { clearTimeout(timer); frame.close(true); resolve(status) }
    const timer = setTimeout(() => finish('error'), 8500)
    try {
      frame.open('https://soundcloud.com/forss/flickermood', null, (type, value) => {
        if (type === 'ready') finish(Array.isArray(value) && value.some(Boolean) ? 'pass' : 'error')
        else if (type === 'offline' || type === 'error') finish('error')
      })
    } catch { finish('error') }
  })
  if (before.phase === 'Playing' && performance.now() - start < 1000) await new Promise(resolve => setTimeout(resolve, 1000))
  const after = playback.state()
  let result: CheckStatus = 'unknown'
  if (currentTrack(after)?.providerId === 'soundcloud') {
    if (after.phase === 'Error') result = 'error'
    else if (before.active === after.active && ['Playing', 'Buffering', 'Loading'].includes(after.phase)) {
      result = after.phase === 'Playing' && after.position > before.position ? 'pass' : 'warning'
    }
  }
  return { widget, playback: result, elapsed: Math.min(120000, Math.round(performance.now() - start)) }
}
