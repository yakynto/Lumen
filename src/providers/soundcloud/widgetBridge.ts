import { publicLink, embedUrl, isPlaylistLink } from './links'
import { displaySound, playlistTrackLimit } from './metadata'
import { collectPlaylist, type PlaylistWidget } from './widgetPlaylist'

interface Widget extends PlaylistWidget {
  bind(name: string, callback: (data: { currentPosition?: number }) => void): void
  unbind(name: string): void
  getDuration(cb: (duration: number) => void): void
  play(): void
  pause(): void
  seekTo(position: number): void
  setVolume(volume: number): void
  isPaused(cb: (paused: boolean) => void): void
}
type EventName = 'READY' | 'ERROR' | 'PLAY' | 'PAUSE' | 'FINISH' | 'PLAY_PROGRESS' | 'SEEK'
declare const SC: { Widget: ((frame: HTMLIFrameElement) => Widget) & { Events: Record<EventName, string> } }

// This bundle runs only at lumen://widget, which has neither preload nor desktop IPC.
let widget: Widget | undefined
let owner: MessagePort | undefined
window.addEventListener('message', event => {
  if (event.source !== parent || event.origin !== 'lumen://app' || event.ports.length !== 1) return
  const port = event.ports[0]!
  owner?.close()
  owner = port
  let ready = false
  let stopped = false
  let confirmingPause = false
  const send = (type: string, value?: unknown) => {
    if (owner === port) port.postMessage({ type, value })
  }
  try {
    const link = publicLink(event.data.link)
    const metadataOnly = event.data.metadataOnly === true
    const playlistImport = metadataOnly && event.data.playlistImport === true && isPlaylistLink(link)
    const first = !widget
    if (!widget) {
      const frame = document.createElement('iframe')
      frame.title = 'SoundCloud'
      frame.allow = metadataOnly ? "autoplay 'none'" : 'autoplay'
      frame.width = '100%'
      frame.height = '166'
      frame.setAttribute('frameborder', '0')
      frame.src = playlistImport ? 'https://w.soundcloud.com/player/?' : embedUrl(link)
      document.body.append(frame)
      widget = SC.Widget(frame)
    }
    const api = widget
    const events = SC.Widget.Events
    const bind = (name: EventName, callback: (data: { currentPosition?: number }) => void) => {
      api.unbind(events[name])
      api.bind(events[name], data => { if (owner === port && !stopped) callback(data) })
    }
    const loaded = () => {
      if (ready || owner !== port || stopped) return
      ready = true
      if (metadataOnly) {
        if (playlistImport) {
          api.getSounds(async entries => {
            if (!Array.isArray(entries)) { send('error'); return }
            const total = entries.length
            if (total > playlistTrackLimit) { send('playlist-too-large'); return }
            const batch = await collectPlaylist(api, link, entries, () => owner === port,
              progress => send('playlist-progress', progress))
            send('playlist-ready', batch)
          })
          return
        }
        api.getSounds(sounds => {
          const rows = Array.isArray(sounds) ? sounds.slice(0, 1001).map(displaySound) : []
          send('ready', rows)
        })
      } else api.getCurrentSound(raw => {
        const track = displaySound(raw)
        if (!track || String(track.id) !== event.data.expected) { send('error'); return }
        api.getDuration(duration => send('ready', [{ ...track, duration }]))
      })
    }
    // On subsequent loads only the load-specific callback may unlock this session.
    bind('READY', () => { if (first && !playlistImport) loaded() })
    bind('ERROR', () => { if (!playlistImport || !ready) send('error') })
    for (const name of ['PLAY', 'PAUSE', 'FINISH', 'PLAY_PROGRESS', 'SEEK'] as const) {
      bind(name, data => {
        if (!ready || metadataOnly) { if (name === 'PLAY') api.pause(); return }
        if (name === 'PLAY') {
          api.getCurrentSound(sound => {
            if (owner !== port || stopped) return
            if (String(displaySound(sound)?.id) !== event.data.expected) { api.pause(); send('error'); return }
            api.isPaused(paused => { if (!paused && !stopped) send('PLAY') })
          })
        } else if (name === 'PAUSE') {
          api.isPaused(paused => {
            if (!paused || stopped) return
            send('PAUSE', data?.currentPosition)
            if (confirmingPause) { confirmingPause = false; send('pausedAck') }
          })
        } else {
          if (name === 'FINISH') api.pause()
          send(name, data?.currentPosition)
        }
      })
    }
    port.onmessage = ({ data }) => {
      if (owner !== port || !ready || stopped || metadataOnly) return
      switch (data.command) {
        case 'play': api.play(); break
        case 'pause':
          confirmingPause = true
          api.pause()
          api.isPaused(paused => {
            if (confirmingPause && paused && !stopped) { confirmingPause = false; send('pausedAck') }
          })
          break
        case 'seek': if (Number.isFinite(data.value)) api.seekTo(Math.max(0, data.value)); break
        case 'volume': if (Number.isFinite(data.value)) api.setVolume(Math.min(100, Math.max(0, data.value))); break
        case 'stop':
          stopped = true
          api.pause()
          api.isPaused(paused => { if (paused) send('stopped') })
          break
      }
    }
    if (!first || playlistImport) api.load(link, { auto_play: false, callback: loaded })
  } catch { send('error') }
})
