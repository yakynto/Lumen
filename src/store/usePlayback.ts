import { useStore } from 'zustand'
import { LocalAudio } from '../playback/LocalAudio'
import { SoundCloudAudio } from '../providers/soundcloud/SoundCloudAudio'
import { WidgetFrame } from '../providers/soundcloud/WidgetFrame'
import { currentTrack, isRunning, PlaybackEngine } from '../playback/PlaybackEngine'
import { restoreSession, saveSession } from '../playback/session'
import { installMediaControls } from '../playback/mediaControls'
import type { LibraryTrack } from '../types/library'
import { useLibrary } from './useLibrary'
import { useRecommendations } from './useRecommendations'
import { ListeningHistory } from '../playback/listeningHistory'
import { providerEnabled, usePreferences } from './preferences'
import { trackKey } from '../types/track'

export const playback = new PlaybackEngine<LibraryTrack>()
const listening = new ListeningHistory()
listening.reset(performance.now())
playback.register('local', emit => new LocalAudio(emit))
const soundCloudFrame = new WidgetFrame()
playback.register('soundcloud', emit => new SoundCloudAudio(soundCloudFrame, emit, async key => {
  const source = await window.lumen.audio(key)
  return source && new URL(source.url).searchParams.get('url')
}))

export const canPlay = (track: LibraryTrack) => !track.missing && providerEnabled(track.providerId) && playback.supports(track.providerId)
  && !!useLibrary.getState().status?.providers.find(provider => provider.id === track.providerId)?.capabilities.playback

export const useCurrentTrack = () => useStore(playback.store, currentTrack)
export const useIsPlaying = () => useStore(playback.store, state => isRunning(state.phase))
export const usePlayback = () => useStore(playback.store)

const storageKey = 'lumen-playback-v1'
let ready = false
let timer: ReturnType<typeof setTimeout> | undefined
function flush() {
  clearTimeout(timer)
  timer = undefined
  if (ready) {
    try { localStorage.setItem(storageKey, saveSession(playback.state())) } catch { /* Storage may be unavailable. */ }
  }
}

useLibrary.subscribe((state, previous) => {
  if (!state.status || state.library === previous.library) return
  if (state.library.historyEnabled !== previous.library.historyEnabled) listening.reset(performance.now())
  if (!ready) {
    let raw = null
    try { raw = localStorage.getItem(storageKey) } catch { /* Start with the default session. */ }
    const settings = usePreferences.getState()
    restoreSession(playback, raw, state.library.tracks.filter(track => providerEnabled(track.providerId)), settings)
    ready = true
    if (settings.autoplay) {
      const restored = currentTrack(playback.state())
      if (restored && canPlay(restored)) void playback.resume()
      else {
        const first = playback.state().queue.find(entry => canPlay(entry.track))
        if (first) void playback.start(first.id)
      }
    }
  } else playback.reconcile(state.library.tracks.filter(track => providerEnabled(track.providerId)))
})

usePreferences.subscribe((state, previous) => {
  if (ready && state.disabledProviders.join(',') !== previous.disabledProviders.join(',')) {
    playback.reconcile(useLibrary.getState().library.tracks.filter(track => providerEnabled(track.providerId)))
  }
})

playback.store.subscribe((state, previous) => {
  if (!ready) return
  if (listening.observe(previous, state, performance.now(), useLibrary.getState().library.historyEnabled)) {
    const track = currentTrack(state)
    if (track) void useLibrary.getState().update({ kind: 'played', track: { providerId: track.providerId, trackId: track.trackId } })
  }
  if (state.phase === 'Error' && previous.phase !== 'Error') {
    const track = currentTrack(state)
    const recommendations = useRecommendations.getState()
    if (navigator.onLine && track?.providerId === 'soundcloud' &&
        recommendations.result?.tracks.some(item => trackKey(item) === trackKey(track))) {
      void window.lumen.recommendationPlaybackFailed({ providerId: track.providerId, trackId: track.trackId })
        .catch(() => {})
    }
    void useLibrary.getState().refresh()
  }
  if (state.queue !== previous.queue || state.phase !== previous.phase || state.volume !== previous.volume ||
    state.muted !== previous.muted || state.repeat !== previous.repeat || state.shuffle !== previous.shuffle) flush()
  else if (!timer) timer = setTimeout(flush, 1000)
})
window.addEventListener('pagehide', flush)
installMediaControls(playback, usePreferences.getState)
