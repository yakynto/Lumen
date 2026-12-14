import { useStore } from 'zustand'
import { LocalAudio } from '../playback/LocalAudio'
import { SoundCloudAudio } from '../providers/soundcloud/SoundCloudAudio'
import { WidgetFrame } from '../providers/soundcloud/WidgetFrame'
import { currentTrack, isRunning, PlaybackEngine } from '../playback/PlaybackEngine'
import { restoreSession, saveSession } from '../playback/session'
import { installMediaControls } from '../playback/mediaControls'
import type { LibraryTrack } from '../types/library'
import { bindMetadata, displayTrack } from './metadata'
import { useLibrary } from './useLibrary'
import { useRecommendations } from './useRecommendations'
import { ListeningHistory } from '../playback/listeningHistory'
import { providerEnabled, usePreferences } from './preferences'
import { trackKey } from '../types/track'
import { ListeningStatistics } from '../playback/ListeningStatistics'
import { WavePlayback } from '../wave/WavePlayback'
import type { WaveSeed } from '../types/wave'
import { t } from '../renderer/language'
import { refreshWaveProfile } from './useWavePreferences'

const statistics = new ListeningStatistics(value => window.lumen.recordListening(value))
export const statisticsResetEvent = 'lumen-statistics-reset'
let resettingStatistics = false
let closingStatistics = false
statistics.setSuspended(true)
export const playback = new PlaybackEngine<LibraryTrack>(undefined, undefined, statistics)
const listening = new ListeningHistory()
listening.reset(performance.now())
playback.register('local', emit => new LocalAudio(emit), 'playbackRate' in HTMLMediaElement.prototype)
const soundCloudFrame = new WidgetFrame()
playback.register('soundcloud', emit => new SoundCloudAudio(soundCloudFrame, emit, async key => {
  const source = await window.lumen.audio(key)
  return source && new URL(source.url).searchParams.get('url')
}))

export const canPlay = (track: LibraryTrack) => !track.missing && providerEnabled(track.providerId) && playback.supports(track.providerId)
  && !!useLibrary.getState().status?.providers.find(provider => provider.id === track.providerId)?.capabilities.playback
export const wavePlayback = new WavePlayback(playback, {
  startWave: window.lumen.startWave, stopWave: window.lumen.stopWave,
  async fillWave(request) {
    const batch = await window.lumen.fillWave(request)
    return { ...batch, tracks: batch.tracks.map(displayTrack) }
  },
}, canPlay)
window.lumen.onWaveChanged(() => { wavePlayback.refresh(); refreshWaveProfile() })
export function startWave(seed?: WaveSeed, direction = '') {
  void wavePlayback.start(seed, direction)
    .catch(() => useLibrary.setState({ message: t('Не удалось запустить волну.') }))
}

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

function reconcile(tracks: LibraryTrack[]) {
  const wave = playback.state().mode === 'wave'
  const known = new Set(tracks.map(trackKey))
  playback.reconcile(tracks.filter(track => providerEnabled(track.providerId) && (!wave || !track.missing)),
    track => wave && !known.has(trackKey(track)) && !!track.metadata.catalogOnly && canPlay(track))
}

let updatingMetadata = false
bindMetadata(key => {
  const { library } = useLibrary.getState()
  const apply = (track: LibraryTrack) => !key || trackKey(track) === key ? displayTrack(track) : track
  const tracks = library.tracks.map(apply)
  if (tracks.some((track, i) => track !== library.tracks[i])) {
    updatingMetadata = true
    try { useLibrary.setState({ library: { ...library, tracks } }) }
    finally { updatingMetadata = false }
  }
  const { queue } = playback.state()
  const updated = queue.map(entry => {
    const track = apply(entry.track)
    return track === entry.track ? entry : { ...entry, track }
  })
  if (updated.some((entry, i) => entry !== queue[i])) playback.store.setState({ queue: updated })
  window.dispatchEvent(new Event(statisticsResetEvent))
})

useLibrary.subscribe((state, previous) => {
  if (updatingMetadata) return
  if (!state.status || state.library === previous.library) return
  statistics.setSuspended(resettingStatistics || closingStatistics || !state.library.historyEnabled)
  if (state.library.historyEnabled !== previous.library.historyEnabled) listening.reset(performance.now())
  if (!ready) {
    let raw = null
    try { raw = localStorage.getItem(storageKey) } catch { /* Start with the default session. */ }
    const settings = usePreferences.getState()
    restoreSession(playback, raw, state.library.tracks.filter(track => providerEnabled(track.providerId)), settings)
    ready = true
  } else reconcile(state.library.tracks)
})

usePreferences.subscribe((state, previous) => {
  if (state.playbackRate !== previous.playbackRate || state.preservePitch !== previous.preservePitch) {
    playback.configureSpeed(state.playbackRate, state.preservePitch)
  }
  if (ready && state.disabledProviders.join(',') !== previous.disabledProviders.join(',')) {
    reconcile(useLibrary.getState().library.tracks)
  }
})

playback.store.subscribe((state, previous) => {
  if (!ready) return
  if (listening.observe(previous, state, performance.now(), useLibrary.getState().library.historyEnabled, previous.playbackRate)) {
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
  if (state.queue !== previous.queue || state.phase !== previous.phase || state.mode !== previous.mode || state.volume !== previous.volume ||
    state.muted !== previous.muted || state.repeat !== previous.repeat || state.shuffle !== previous.shuffle) flush()
  else if (!timer) timer = setTimeout(flush, 1000)
})
window.addEventListener('pagehide', flush)
window.lumen.onFlushListening(async () => {
  closingStatistics = true
  statistics.setSuspended(true)
  await statistics.flush()
})

export async function resetListeningStatistics() {
  resettingStatistics = true
  statistics.setSuspended(true)
  try {
    await statistics.flush()
    await window.lumen.resetStatistics()
    window.dispatchEvent(new Event(statisticsResetEvent))
  } finally {
    resettingStatistics = false
    statistics.setSuspended(closingStatistics || !useLibrary.getState().library.historyEnabled)
  }
}

installMediaControls(playback, usePreferences.getState)
