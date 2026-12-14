import type { TrackKey } from './track'
import type { LyricsLine, LyricsResult } from './lyrics'

export const recognitionModes = ['fast', 'standard', 'accurate'] as const
export type RecognitionMode = typeof recognitionModes[number]
export type RecognitionAsset = RecognitionMode | 'vad' | 'cuda'
export interface RecognitionSettings {
  enabled: boolean
  mode: RecognitionMode
  device: 'cpu' | 'gpu'
  threads: number
  isolate: boolean
  language: 'auto' | 'ru' | 'en'
}
export const recognitionDefaults: RecognitionSettings = {
  enabled: false, mode: 'standard', device: 'cpu', threads: 2, isolate: true, language: 'auto',
}
export type RecognitionError = 'disabled' | 'busy' | 'source' | 'models' | 'gpu' | 'decode' | 'engine' | 'changed'
export type RecognitionJob = {
  track: TrackKey
  id: number
  mode: RecognitionMode
  phase: 'preparing' | 'recognizing' | 'cancelling' | 'complete' | 'empty' | 'cancelled' | 'failed'
  progress: number | null
  error?: RecognitionError
}
export interface RecognitionState {
  settings: RecognitionSettings
  models: Array<{ id: RecognitionAsset; bytes: number; ready: boolean }>
  maxThreads: number
  available: boolean
  gpuAvailable: boolean
  job: RecognitionJob | null
  download: { asset: RecognitionAsset; received: number } | null
}

export const maxRecognitionDurationMs = 15 * 60_000
export interface LyricsRecognitionAPI {
  state(): Promise<RecognitionState>
  onState(listener: (state: RecognitionState) => void): () => void
  configure(settings: RecognitionSettings): Promise<RecognitionState>
  asset(asset: RecognitionAsset, action: 'download' | 'delete'): Promise<void>
  cancelDownload(): Promise<void>
  start(track: TrackKey, authorized: true): Promise<RecognitionError | null>
  cancel(): Promise<void>
  save(track: TrackKey, lines: LyricsLine[]): Promise<LyricsResult>
}
