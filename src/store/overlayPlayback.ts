import { currentTrack, isRunning, type PlayerState } from '../playback/PlaybackEngine'
import { artworkSampleMode, neutralArtworkColor, sampleArtwork } from '../renderer/artworkColor'
import type { LibraryTrack } from '../types/library'
import { overlayArtworkOrigin, overlayQueueLimit, type OverlayArtwork, type OverlayClock, type OverlayDemand, type OverlayPlaybackCommand,
  type OverlayTrack } from '../types/overlay'
import { playbackRates } from '../types/playbackSpeed'
import { trackKey } from '../types/track'
import { usePreferences } from './preferences'
import { useLibrary } from './useLibrary'
import { canPlay, playback, startWave, wavePlayback } from './usePlayback'

function clockFor({ active, position, duration, phase, playbackRate, progressRevision }: PlayerState<LibraryTrack>): OverlayClock {
  return { active, position, duration, playing: phase === 'Playing', rate: playbackRate, revision: progressRevision }
}

export function connectOverlayPlayback() {
  const api = window.lumen.overlay
  let demand: OverlayDemand = { revision: -1, full: false, artwork: false }
  let dispose: (() => void)[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let artSource: string | null = null
  let artwork: OverlayArtwork | null = null
  let artRequested = false
  let trackSignature = ''
  let modelSignature = ''
  let queueSource: PlayerState<LibraryTrack>['queue'] | undefined
  let queueStart = -1
  let queuePage: number | undefined
  let lastClock = ''
  let waveReaction: { key: string; disliked: boolean } | undefined
  let waveRevision = 0
  let reactionKey: string | undefined
  let ratingPending: 'favorite' | 'dislike' | undefined
  const summary = (track: LibraryTrack): OverlayTrack => ({
    key: trackKey(track), title: track.title.slice(0, 1024), artist: track.artist?.slice(0, 1024) ?? null,
    provider: track.providerId,
  })

  function publishTrack(state: PlayerState<LibraryTrack>, track: LibraryTrack | undefined) {
    const key = track && trackKey(track)
    const signature = JSON.stringify([key, track?.title, track?.artist, state.phase])
    if (signature !== trackSignature) {
      trackSignature = signature
      api.publish({ kind: 'track', track: track ? summary(track) : null, phase: state.phase })
    }
    const source = track?.artwork ?? null
    if (!key) { artwork = null; return }
    if (source !== artSource || key !== artwork?.key) {
      artSource = source
      artRequested = false
      const local = source && artworkSampleMode(source) === 'local' ? overlayArtworkOrigin + new URL(source).pathname : null
      artwork = { key, src: local, tint: null }
      if (demand.artwork) api.publish({ kind: 'art', art: artwork })
    }
    const current = artwork
    if (!demand.artwork || !current || !source || artRequested) return
    artRequested = true
    void sampleArtwork(source).then(({ preview, color }) => {
      if (artwork !== current) return
      artwork = { key, src: current.src ?? preview, tint: color !== neutralArtworkColor ? color : null }
      if (demand.artwork) api.publish({ kind: 'art', art: artwork })
    })
  }

  function modelFor(state: PlayerState<LibraryTrack>, track = currentTrack(state)) {
    const { active, phase, volume, muted, shuffle, repeat, mode, queue } = state
    const { status, direction } = wavePlayback.store.getState()
    const { preservePitch, playbackRate } = usePreferences.getState()
    const speed = !!track && playback.supportsSpeed(track.providerId)
    const index = queue.findIndex(entry => entry.id === active)
    const wraps = mode === 'manual' && repeat === 'all'
    return {
      active, phase, volume, muted, shuffle, repeat, rate: playbackRate, speed, pitch: preservePitch,
      favorite: track?.favorite ?? false, wave: mode === 'wave', waveStatus: status, waveDirection: direction.slice(0, 1024),
      disliked: !!track && waveReaction?.key === trackKey(track) && waveReaction.disliked,
      canToggle: isRunning(phase) || (track ? canPlay(track) : queue.length !== 0),
      canPrevious: active !== null && (wraps || index > 0 || state.position > 3000),
      canNext: queue.length > 0 && (wraps || index < queue.length - 1),
    }
  }

  function publishModel(state = playback.state()) {
    if (!demand.full) return
    const model = modelFor(state)
    const signature = JSON.stringify(model)
    if (signature === modelSignature) return
    modelSignature = signature
    api.publish({ kind: 'model', model })
  }

  function queueFor(state: PlayerState<LibraryTrack>, force = false) {
    const { queue, active } = state
    const index = queue.findIndex(entry => entry.id === active)
    const requested = queuePage ?? Math.max(0, index)
    const last = Math.max(0, queue.length - 1)
    const start = Math.floor(Math.min(last, requested) / overlayQueueLimit) * overlayQueueLimit
    if (!force && queue === queueSource && start === queueStart) return
    queueSource = queue
    queueStart = start
    return { count: queue.length, offset: start, entries: queue.slice(start, start + overlayQueueLimit)
      .map(({ id, track }) => ({ id, title: track.title.slice(0, 1024), artist: track.artist?.slice(0, 1024) ?? null })) }
  }

  function publishQueue(state: PlayerState<LibraryTrack>) {
    const queue = queueFor(state)
    if (queue) api.publish({ kind: 'queue', queue })
  }

  function publishClock() {
    clearTimeout(timer)
    timer = undefined
    if (!demand.full) return
    const clock = clockFor(playback.state())
    const signature = JSON.stringify(clock)
    if (signature === lastClock) return
    lastClock = signature
    api.publish({ kind: 'clock', clock })
  }

  function refreshReaction(force = false) {
    if (!demand.full) return
    const state = playback.state()
    const track = state.mode === 'wave' ? currentTrack(state) : undefined
    const key = track && trackKey(track)
    if (!force && key === reactionKey) return
    reactionKey = key
    const revision = ++waveRevision
    if (!track || !key) { waveReaction = undefined; return }
    const { providerId, trackId } = track
    void window.lumen.waveDisliked({ providerId, trackId }).then(disliked => {
      if (revision !== waveRevision || !demand.full) return
      waveReaction = { key, disliked }
      publishModel()
    }).catch(() => {})
  }

  const observe = (state: PlayerState<LibraryTrack>, before?: PlayerState<LibraryTrack>) => {
    if (demand.revision < 0) return
    if (!before || state.active !== before.active || state.queue !== before.queue || state.phase !== before.phase) {
      publishTrack(state, currentTrack(state))
    }
    if (!demand.full) return
    if (!before || state.active !== before.active) queuePage = undefined
    if (!before || state.active !== before.active || state.queue !== before.queue) publishQueue(state)
    if (!before || state.active !== before.active || state.queue !== before.queue || state.phase !== before.phase ||
        state.volume !== before.volume || state.muted !== before.muted || state.shuffle !== before.shuffle ||
        state.repeat !== before.repeat || state.mode !== before.mode || (state.position > 3000) !== (before.position > 3000)) {
      refreshReaction()
      publishModel(state)
    }
    if (!before || state.active !== before.active || state.phase !== before.phase || state.duration !== before.duration ||
        state.playbackRate !== before.playbackRate || state.progressRevision !== before.progressRevision) publishClock()
    else if (!timer && state.position !== before.position) timer = setTimeout(publishClock, 200)
  }

  const subscribe = (next: OverlayDemand) => {
    if (next.revision <= demand.revision) return
    const previous = demand
    demand = next
    clearTimeout(timer)
    timer = undefined
    if (!next.full && previous.full) {
      dispose.forEach(unsubscribe => unsubscribe())
      dispose = []
      ++waveRevision
    }
    if (next.full && !previous.full) {
      queuePage = undefined
      waveReaction = undefined
      reactionKey = undefined
      dispose.push(wavePlayback.store.subscribe(() => publishModel()))
      dispose.push(usePreferences.subscribe((state, before) => {
        if (state.playbackRate !== before.playbackRate || state.preservePitch !== before.preservePitch) publishModel()
      }))
      dispose.push(useLibrary.subscribe((state, before) => {
        if (state.status !== before.status) publishModel()
      }))
      dispose.push(window.lumen.onWaveChanged(() => refreshReaction(true)))
    }
    const state = playback.state()
    const track = currentTrack(state)
    publishTrack(state, track)
    if (next.artwork && !previous.artwork && artwork) api.publish({ kind: 'art', art: artwork })
    if (!next.full) return
    // Sample one store version and send it before any later incremental update.
    const model = modelFor(state, track)
    const clock = clockFor(state)
    modelSignature = JSON.stringify(model)
    lastClock = JSON.stringify(clock)
    api.publish({ kind: 'snapshot', revision: next.revision, state: {
      track: track ? summary(track) : null, art: artwork, model, clock,
      queue: queueFor(state, true)!,
    } })
    refreshReaction()
  }

  async function command(command: OverlayPlaybackCommand) {
    const state = playback.state()
    const track = currentTrack(state)
    switch (command.kind) {
      case 'toggle': if (isRunning(state.phase) || !track || canPlay(track)) await playback.toggle(); return
      case 'previous': await playback.step(-1); return
      case 'next': await playback.step(1); return
      case 'mute': playback.mute(); return
      case 'shuffle': if (state.mode !== 'wave') playback.toggleShuffle(); return
      case 'repeat': if (state.mode !== 'wave') playback.toggleRepeat(); return
      case 'volume': playback.setVolume(command.value); return
      case 'seek': if (command.id === state.active) await playback.seek(command.value); return
      case 'queuePage':
        queuePage = command.offset
        publishQueue(state)
        return
      case 'rate': {
        const speed = playbackRates.find(rate => rate === command.value)
        if (speed !== undefined && track && playback.supportsSpeed(track.providerId)) usePreferences.getState().setPlaybackRate(speed)
        return
      }
      case 'pitch':
        if (track && playback.supportsSpeed(track.providerId)) await usePreferences.getState().save({ preservePitch: command.value })
        return
      case 'wave':
        if (state.mode === 'wave') wavePlayback.stop()
        else startWave()
        return
      case 'rebuild': if (state.mode === 'wave') wavePlayback.rebuild(); return
      case 'playEntry': {
        const entry = state.queue.find(entry => entry.id === command.id)
        if (entry && canPlay(entry.track)) {
          playback.leaveWave()
          await playback.start(command.id)
        }
        return
      }
      case 'favorite': case 'dislike': {
        if (ratingPending || !track || state.active !== command.id) return
        const { providerId, trackId } = track
        const key = { providerId, trackId }
        ratingPending = command.kind
        try {
          if (command.kind === 'favorite') await useLibrary.getState().update({ kind: 'favorite', track: key, value: !track.favorite })
          else if (state.mode === 'wave') {
            const disliked = await window.lumen.waveDisliked(key)
            if (playback.state().active !== command.id || playback.state().mode !== 'wave') return
            await window.lumen.waveDislike(key, !disliked)
          }
        } finally { ratingPending = undefined }
      }
    }
  }

  const unsubscribe = [
    playback.store.subscribe(observe),
    api.onDemand(subscribe),
    api.onCommand(input => { void command(input).catch(() => api.publish({ kind: 'error' })) }),
  ]
  let closed = false
  void api.sourceReady().then(next => { if (!closed) subscribe(next) }).catch(() => {})
  window.addEventListener('pagehide', () => {
    closed = true
    demand = { ...demand, full: false, artwork: false }
    for (const stop of [...unsubscribe, ...dispose]) stop()
    clearTimeout(timer)
  }, { once: true })
}
