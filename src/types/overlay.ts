import type { Phase, Repeat } from '../playback/PlaybackEngine'
import type { ThemeTokens } from '../themes/ThemeDefinition'
import type { WaveStatus } from '../wave/WavePlayback'
import type { MotionSettings } from './motion'
import type { OverlayMode, OverlaySettings } from './overlaySettings'
import { playbackRates, type PlaybackRate } from './playbackSpeed'

export const overlayURL = 'lumen://overlay/index.html'
export const overlayArtworkOrigin = 'lumen://overlay'
export const overlayChannels = {
  demand: 'lumen:overlay:demand', sourceReady: 'lumen:overlay:source-ready',
  command: 'lumen:overlay:command', publish: 'lumen:overlay:publish',
  read: 'lumen:overlay:read', preview: 'lumen:overlay:preview', capture: 'lumen:overlay:capture',
  status: 'lumen:overlay:status', preferences: 'lumen:overlay:preferences',
  viewReady: 'lumen:overlay:view-ready', viewCommand: 'lumen:overlay:view-command', viewEvent: 'lumen:overlay:view-event',
} as const

export const overlaySizes = {
  compact: { width: 364, height: 118 }, standard: { width: 376, height: 254 }, expanded: { width: 376, height: 495 },
} satisfies Record<OverlayMode, { width: number; height: number }>
export const nowPlayingSize = { width: 316, height: 94 }
export const overlayQueueLimit = 200
export interface OverlayDemand { revision: number; full: boolean; artwork: boolean }

export interface OverlayTrack {
  key: string
  title: string
  artist: string | null
  provider: string
}
export interface OverlayArtwork {
  key: string
  src: string | null
  tint: string | null
}
export interface OverlayModel {
  active: number | null
  phase: Phase
  volume: number
  muted: boolean
  shuffle: boolean
  repeat: Repeat
  rate: PlaybackRate
  speed: boolean
  pitch: boolean
  favorite: boolean
  disliked: boolean
  canToggle: boolean
  canPrevious: boolean
  canNext: boolean
  wave: boolean
  waveStatus: WaveStatus
  waveDirection: string
}
export interface OverlayClock {
  active: number | null
  position: number
  duration: number
  playing?: boolean
  rate?: PlaybackRate
  revision?: number
}
export interface OverlayQueue {
  count: number
  offset: number
  entries: { id: number; title: string; artist: string | null }[]
}

export interface OverlaySnapshot {
  track: OverlayTrack | null
  art: OverlayArtwork | null
  model: OverlayModel
  clock: OverlayClock
  queue: OverlayQueue
}

export type OverlayUpdate =
  | { kind: 'snapshot'; revision: number; state: OverlaySnapshot }
  | { kind: 'track'; track: OverlayTrack | null; phase: Phase }
  | { kind: 'art'; art: OverlayArtwork }
  | { kind: 'model'; model: OverlayModel }
  | { kind: 'clock'; clock: OverlayClock }
  | { kind: 'queue'; queue: OverlayQueue }
  | { kind: 'error' }

export type OverlayPlaybackCommand =
  | { kind: 'toggle' | 'previous' | 'next' | 'mute' | 'shuffle' | 'repeat' | 'wave' | 'rebuild' }
  | { kind: 'favorite' | 'dislike' | 'playEntry'; id: number }
  | { kind: 'seek'; id: number; value: number }
  | { kind: 'queuePage'; offset: number }
  | { kind: 'volume' | 'rate'; value: number }
  | { kind: 'pitch'; value: boolean }
export type OverlayViewCommand = OverlayPlaybackCommand
  | { kind: 'mode'; mode: OverlayMode }
  | { kind: 'pin' | 'passthrough' | 'hide' }
  | { kind: 'hover'; value: boolean }

export interface OverlayStatus {
  shortcut: 'registered' | 'disabled' | 'conflict'
  monitors: { id: number; label: string; primary: boolean }[]
}
export interface OverlayAppearance {
  language: 'ru' | 'en'
  theme: string
  scheme: 'light' | 'dark'
  tokens: ThemeTokens
  motion: MotionSettings
  glow: number
}
export interface OverlayView {
  surface: 'player' | 'toast'
  appearance: OverlayAppearance
  mode: OverlayMode
  opacity: number
  blur: number
  pinned: boolean
  passthrough: boolean
}
export type OverlayEvent = OverlayUpdate
  | { kind: 'view'; view: OverlayView }
  | { kind: 'visible'; value: boolean }
  | { kind: 'toast'; track: OverlayTrack; art: OverlayArtwork | null }
  | { kind: 'dismiss-toast' }

export interface OverlayDesktopAPI {
  sourceReady(): Promise<OverlayDemand>
  onDemand(listener: (demand: OverlayDemand) => void): () => void
  onCommand(listener: (command: OverlayPlaybackCommand) => void): () => void
  publish(update: OverlayUpdate): void
  status(): Promise<OverlayStatus>
  onStatus(listener: (status: OverlayStatus) => void): () => void
  onPreferences(listener: (preferences: OverlaySettings) => void): () => void
  preview(): Promise<boolean>
  capture(active: boolean): Promise<void>
}
export interface OverlayViewAPI {
  ready(): void
  command(command: OverlayViewCommand): Promise<void>
  onEvent(listener: (event: OverlayEvent) => void): () => void
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const finite = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
const id = (value: unknown): value is number => finite(value, 1, Number.MAX_SAFE_INTEGER) && Number.isSafeInteger(value)
const entry = (value: unknown) => value === null || id(value)
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max
const name = (value: unknown) => text(value, 1024)
const artist = (value: unknown) => value === null || name(value)
const maxTime = 2 ** 48
const rate = (value: unknown) => playbackRates.some(rate => rate === value)
const phase = (value: unknown) =>
  ['Idle', 'Loading', 'Playing', 'Paused', 'Buffering', 'Ended', 'Error'].some(phase => phase === value)

export function validOverlayCommand(input: unknown): input is OverlayViewCommand {
  if (!record(input)) return false
  switch (input.kind) {
    case 'toggle': case 'previous': case 'next': case 'mute': case 'shuffle': case 'repeat':
    case 'wave': case 'rebuild': case 'pin': case 'passthrough': case 'hide':
      return true
    case 'mode': return input.mode === 'compact' || input.mode === 'standard' || input.mode === 'expanded'
    case 'pitch': case 'hover': return typeof input.value === 'boolean'
    case 'favorite': case 'dislike': case 'playEntry': return id(input.id)
    case 'seek': return id(input.id) && finite(input.value, 0, maxTime)
    case 'queuePage': return input.offset === 0 || id(input.offset)
    case 'volume': return finite(input.value, 0, 1)
    case 'rate': return rate(input.value)
    default: return false
  }
}

export function validOverlayUpdate(input: unknown): input is OverlayUpdate {
  if (!record(input)) return false
  switch (input.kind) {
    case 'snapshot': {
      const { state } = input
      return id(input.revision) && record(state) &&
        validOverlayUpdate({ kind: 'track', track: state.track, phase: 'Idle' }) &&
        (state.art === null || record(state.track) && record(state.art) && state.art.key === state.track.key &&
          validOverlayUpdate({ kind: 'art', art: state.art })) &&
        validOverlayUpdate({ kind: 'model', model: state.model }) &&
        validOverlayUpdate({ kind: 'clock', clock: state.clock }) &&
        validOverlayUpdate({ kind: 'queue', queue: state.queue })
    }
    case 'track': {
      const { track } = input
      return phase(input.phase) && (track === null || record(track) && text(track.key, 8192) &&
        name(track.title) && artist(track.artist) && text(track.provider, 64) && /^[a-z][a-z0-9-]*$/.test(track.provider))
    }
    case 'art': {
      const { art } = input
      return record(art) && text(art.key, 8192) &&
        (art.tint === null || text(art.tint, 7) && /^#[0-9a-f]{6}$/.test(art.tint)) &&
        (art.src === null || text(art.src, 65536) &&
          (/^lumen:\/\/overlay\/artwork\/[a-f0-9]{64}$/.test(art.src) || /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(art.src)))
    }
    case 'clock': {
      const { clock } = input
      return record(clock) && entry(clock.active) && finite(clock.position, 0, maxTime) && finite(clock.duration, 0, maxTime) &&
        (clock.playing === undefined || typeof clock.playing === 'boolean') &&
        (clock.rate === undefined || playbackRates.some(rate => rate === clock.rate)) &&
        (clock.revision === undefined || clock.revision === 0 || id(clock.revision))
    }
    case 'queue': {
      const { queue } = input
      return record(queue) && finite(queue.count, 0, Number.MAX_SAFE_INTEGER) &&
        finite(queue.offset, 0, queue.count) && Number.isSafeInteger(queue.offset) && Array.isArray(queue.entries) &&
        queue.entries.length <= overlayQueueLimit &&
        queue.entries.every(item => record(item) && id(item.id) && name(item.title) && artist(item.artist))
    }
    case 'model': {
      const { model } = input
      return record(model) && entry(model.active) && finite(model.volume, 0, 1) && rate(model.rate) &&
        phase(model.phase) &&
        ['off', 'one', 'all'].some(repeat => repeat === model.repeat) &&
        ['idle', 'searching', 'playing', 'waiting'].some(status => status === model.waveStatus) && name(model.waveDirection) &&
        ['muted', 'shuffle', 'speed', 'pitch', 'favorite', 'disliked', 'canToggle', 'canPrevious', 'canNext', 'wave']
          .every(key => typeof model[key] === 'boolean')
    }
    case 'error': return true
    default: return false
  }
}
