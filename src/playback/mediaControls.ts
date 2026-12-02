import type { Track } from '../types/track'
import { currentTrack, isRunning, type PlaybackEngine } from './PlaybackEngine'
import { defaultShortcuts, shortcutOf } from '../types/settings'

export function installMediaControls<T extends Track>(engine: PlaybackEngine<T>,
  settings = () => ({ hotkeys: true, shortcuts: defaultShortcuts })) {
  window.addEventListener('keydown', event => {
    const target = event.target
    if (event.defaultPrevented || event.isComposing || event.repeat || (target instanceof HTMLElement &&
      (target.isContentEditable || target.closest('input, textarea, select, [role=textbox], [role=slider]')))) return
    const { hotkeys, shortcuts } = settings()
    const binding = shortcutOf(event)
    if (!hotkeys || !binding) return
    const s = engine.state()
    if (!s.queue.length) return
    switch (binding) {
      case shortcuts.play:
        if (binding === 'Space' && target instanceof Element && target.closest('button, a, [role=button]')) return
        void engine.toggle(); break
      case shortcuts.mute: engine.mute(); break
      case shortcuts.forward: void engine.seek(s.position + 5000); break
      case shortcuts.back: void engine.seek(s.position - 5000); break
      case shortcuts.next: void engine.step(1); break
      case shortcuts.previous: void engine.step(-1); break
      default: return
    }
    event.preventDefault()
  })
  if (!navigator.mediaSession) return
  const media = navigator.mediaSession
  const actions: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
    play: engine.resume, pause: engine.pause, stop: engine.stop,
    nexttrack: () => engine.step(1), previoustrack: () => engine.step(-1),
    seekto: details => { if (details.seekTime !== undefined) void engine.seek(details.seekTime * 1000) },
    seekforward: details => engine.seek(engine.state().position + (details.seekOffset ?? 10) * 1000),
    seekbackward: details => engine.seek(engine.state().position - (details.seekOffset ?? 10) * 1000),
  }
  for (const [name, handler] of Object.entries(actions)) {
    try { media.setActionHandler(name as MediaSessionAction, handler) } catch { /* Optional platform action. */ }
  }
  engine.store.subscribe((s, previous) => {
    const track = currentTrack(s)
    if (track !== currentTrack(previous)) {
      media.metadata = track ? new MediaMetadata({ title: track.title, artist: track.artist ?? '',
        album: track.album ?? '', artwork: track.artwork ? [{ src: track.artwork }] : [] }) : null
    }
    media.playbackState = isRunning(s.phase) ? 'playing' : track ? 'paused' : 'none'
    if (typeof media.setPositionState === 'function') {
      if (track && s.duration > 0) media.setPositionState({ duration: s.duration / 1000,
        position: Math.min(s.duration, s.position) / 1000, playbackRate: 1 })
      else media.setPositionState()
    }
  })
}
