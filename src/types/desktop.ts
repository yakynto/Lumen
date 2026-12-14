import type { Preset } from './effects'
import type { ProviderInfo } from '../core/providers'
import type { BatchImportResult, DropEvent, ImportProgress, LibraryAction, LibrarySnapshot } from './library'
import type { MetadataDetails, MetadataEdit, MetadataLabel, MetadataProgress } from './metadata'
import type { TrackKey } from './track'
import type { LyricsImportResult, LyricsLookupOptions, LyricsResult, LyricsSourceStatus } from './lyrics'
import type { LyricsRecognitionAPI } from './lyricsRecognition'
import type { WidgetSound } from '../providers/soundcloud/metadata'
import type { SearchRequest, SearchResult } from './search'
import type { AppSettings, SettingsPatch } from './settings'
import type { OverlayDesktopAPI } from './overlay'
import type { CustomTheme, CustomThemeDraft, ThemeImage } from './customTheme'
import type { ZapretAPI } from './zapret'
import type { ListeningCheckpoint, StatisticsPeriod, StatisticsReport } from './statistics'
import type { ChartSource, RecommendationRequest, RecommendationResult } from './recommendations'
import type { WaveBatch, WavePreferences, WaveRequest, WaveSeed, WaveSettings } from './wave'
import type { LikesImportProgress, LikesImportRequest, LikesImportResult, PlaylistImportReport, PlaylistImportResult,
  PlaylistPreparation, PlaylistRetryPreparation, PlaylistRetryResult, PlaylistSoundBatch } from './soundcloudImport'

export const channels = {
  windowVisibility: 'lumen:window-visibility',
  lyricsLookup: 'lumen:lyrics-lookup', lyricsImport: 'lumen:lyrics-import', lyricsOffset: 'lumen:lyrics-offset',
  lyricsClearCache: 'lumen:lyrics-clear-cache',
  lyricsSelect: 'lumen:lyrics-select', lyricsEdit: 'lumen:lyrics-edit', lyricsStatuses: 'lumen:lyrics-statuses',
  lyricsOpenSource: 'lumen:lyrics-open-source',
  metadataDetails: 'lumen:metadata-details', metadataCheck: 'lumen:metadata-check',
  metadataEdit: 'lumen:metadata-edit', metadataLabels: 'lumen:metadata-labels', metadataChanged: 'lumen:metadata-changed',
  metadataBatch: 'lumen:metadata-batch', metadataClear: 'lumen:metadata-clear',
  lyricsFocus: 'lumen:lyrics-focus',
  recognitionState: 'lumen:recognition-state', recognitionChanged: 'lumen:recognition-changed',
  recognitionConfigure: 'lumen:recognition-configure', recognitionAsset: 'lumen:recognition-asset',
  recognitionCancelDownload: 'lumen:recognition-cancel-download', recognitionStart: 'lumen:recognition-start',
  recognitionCancel: 'lumen:recognition-cancel', recognitionSave: 'lumen:recognition-save',
  startWave: 'lumen:start-wave', fillWave: 'lumen:fill-wave', stopWave: 'lumen:stop-wave',
  waveDisliked: 'lumen:wave-disliked', waveDislike: 'lumen:wave-dislike', resetWaveProfile: 'lumen:reset-wave-profile',
  waveChanged: 'lumen:wave-changed',
  wavePreferences: 'lumen:wave-preferences', saveWaveSettings: 'lumen:save-wave-settings',
  statistics: 'lumen:statistics', recordListening: 'lumen:record-listening', resetStatistics: 'lumen:reset-statistics',
  flushListening: 'lumen:flush-listening', listeningFlushed: 'lumen:listening-flushed',
  previewCaptionColor: 'lumen:preview-caption-color',
  stageThemeChunk: 'lumen:stage-theme-chunk', readThemeAnimation: 'lumen:read-theme-animation', discardThemeMedia: 'lumen:discard-theme-media',
  customThemes: 'lumen:custom-themes', stageThemeImage: 'lumen:stage-theme-image', saveCustomTheme: 'lumen:save-custom-theme',
  duplicateCustomTheme: 'lumen:duplicate-custom-theme', deleteCustomTheme: 'lumen:delete-custom-theme',
  importCustomTheme: 'lumen:import-custom-theme', exportCustomTheme: 'lumen:export-custom-theme',
  importEffects: 'lumen:import-effects', exportEffects: 'lumen:export-effects',
  importFullscreenLayout: 'lumen:import-fullscreen-layout', exportFullscreenLayout: 'lumen:export-fullscreen-layout',
  status: 'lumen:status', importFile: 'lumen:import-file', library: 'lumen:library',
  updateLibrary: 'lumen:update-library', importFiles: 'lumen:import-files',
  importFolders: 'lumen:import-folders', drop: 'lumen:drop', fullscreen: 'lumen:fullscreen',
  audio: 'lumen:audio', relocate: 'lumen:relocate', cancelImport: 'lumen:cancel-import',
  importProgress: 'lumen:import-progress',
  importSoundCloud: 'lumen:import-soundcloud',
  prepareSoundCloudPlaylist: 'lumen:prepare-soundcloud-playlist', saveSoundCloudPlaylist: 'lumen:save-soundcloud-playlist',
  playlistImportReport: 'lumen:playlist-import-report', openSkippedPlaylistTrack: 'lumen:open-skipped-playlist-track',
  preparePlaylistRetry: 'lumen:prepare-playlist-retry', savePlaylistRetry: 'lumen:save-playlist-retry',
  importSoundCloudLikes: 'lumen:import-soundcloud-likes', cancelSoundCloudLikes: 'lumen:cancel-soundcloud-likes',
  soundCloudLikesProgress: 'lumen:soundcloud-likes-progress',
  search: 'lumen:search', cancelSearch: 'lumen:cancel-search',
  retainSoundCloud: 'lumen:retain-soundcloud',
  playlistCover: 'lumen:playlist-cover', rescanFolders: 'lumen:rescan-folders', openTrackSource: 'lumen:open-track-source',
  settings: 'lumen:settings', updateSettings: 'lumen:update-settings', transfer: 'lumen:transfer',
  libraryChanged: 'lumen:library-changed', clearArtwork: 'lumen:clear-artwork', providerAccess: 'lumen:provider-access',
  recommendations: 'lumen:recommendations', hideRecommendation: 'lumen:hide-recommendation', openChartSource: 'lumen:open-chart-source',
  recommendationPlaybackFailed: 'lumen:recommendation-playback-failed',
} as const

export type TransferKind = 'settings' | 'playlists'
export type TransferDirection = 'export' | 'import'
export type TransferResult = { missing: number; settings?: AppSettings } | null
export interface ProviderStatus extends ProviderInfo {
  enabled: boolean
  connection: 'unneeded' | 'connected' | 'disconnected' | 'unavailable'
  searchAvailable: boolean | null
}

export interface StartupStatus {
  version: string
  trackCount: number
  providers: ProviderInfo[]
  providerStatus?: ProviderStatus[]
  systemLogin?: boolean
}

export type ImportResult =
  | { status: 'imported'; title: string }
  | { status: 'cancelled' }
  | { status: 'failed' }

export interface DesktopAPI {
  overlay: OverlayDesktopAPI
  lyricsRecognition: LyricsRecognitionAPI
  lookupLyrics(track: TrackKey, durationMs: number | null, retry: boolean, options?: LyricsLookupOptions): Promise<LyricsResult>
  clearLyricsCache(): Promise<void>
  importLyrics(track: TrackKey): Promise<LyricsImportResult>
  setLyricsOffset(track: TrackKey, offsetMs: number, variant?: string): Promise<void>
  selectLyrics(track: TrackKey, variant: string | null): Promise<LyricsResult>
  saveLyricsEdit(track: TrackKey, format: 'txt' | 'lrc', content: string): Promise<LyricsImportResult>
  lyricsStatuses(): Promise<LyricsSourceStatus[]>
  openLyricsSource(track: TrackKey, variant: string): Promise<void>
  metadataDetails(track: TrackKey): Promise<MetadataDetails>
  metadataCheck(track: TrackKey): Promise<MetadataDetails>
  metadataEdit(track: TrackKey, edit: MetadataEdit): Promise<MetadataDetails>
  metadataLabels(): Promise<MetadataLabel[]>
  metadataBatch(action: 'start' | 'stop' | 'status'): Promise<MetadataProgress>
  metadataClear(): Promise<void>
  onMetadataChanged(listener: (label: MetadataLabel | null) => void): () => void
  focusLyrics(track: TrackKey | null): Promise<void>
  onWindowVisibility(listener: (visible: boolean) => void): () => void
  startWave(session: number, seed?: WaveSeed): Promise<void>
  fillWave(request: WaveRequest): Promise<WaveBatch>
  stopWave(session: number): Promise<void>
  waveDisliked(track: TrackKey): Promise<boolean>
  waveDislike(track: TrackKey, disliked: boolean): Promise<void>
  resetWaveProfile(): Promise<void>
  onWaveChanged(listener: () => void): () => void
  wavePreferences(): Promise<WavePreferences>
  saveWaveSettings(settings: WaveSettings): Promise<WavePreferences>
  statistics(period: StatisticsPeriod): Promise<StatisticsReport>
  recordListening(checkpoint: ListeningCheckpoint): Promise<void>
  resetStatistics(): Promise<void>
  onFlushListening(listener: () => Promise<void>): void
  previewCaptionColor(color: string | null): Promise<void>
  customThemes(): Promise<CustomTheme[]>
  stageThemeChunk(offset: number, bytes: Uint8Array, last: boolean): Promise<import('./themeMedia').ThemeMedia | null>
  readThemeAnimation(hash: string): Promise<Uint8Array>
  discardThemeMedia(hash: string): Promise<void>
  stageThemeImage(bytes: Uint8Array, pixels: Uint8Array): Promise<ThemeImage>
  saveCustomTheme(id: string | null, draft: CustomThemeDraft): Promise<CustomThemeUpdate>
  duplicateCustomTheme(id: string, name: string): Promise<CustomThemeUpdate>
  importCustomTheme(): Promise<CustomThemeUpdate | { pending: CustomThemeDraft } | null>
  exportCustomTheme(id: string): Promise<boolean>
  importEffects(): Promise<Preset | null>
  exportEffects(preset: Preset): Promise<boolean>
  importFullscreenLayout(): Promise<Omit<NamedLayout, 'id'> | null>
  exportFullscreenLayout(layout: Omit<NamedLayout, 'id'>): Promise<boolean>
  deleteCustomTheme(id: string): Promise<CustomThemeUpdate>
  zapret: ZapretAPI
  importSoundCloud(link: string, sounds: WidgetSound[]): Promise<number>
  prepareSoundCloudPlaylist(link: string): Promise<PlaylistPreparation>
  saveSoundCloudPlaylist(token: string, batch: PlaylistSoundBatch): Promise<PlaylistImportResult>
  playlistImportReport(playlistId: number): Promise<PlaylistImportReport | null>
  openSkippedPlaylistTrack(playlistId: number, entryId: number): Promise<void>
  preparePlaylistRetry(playlistId: number, entryId: number | null): Promise<PlaylistRetryPreparation>
  savePlaylistRetry(token: string, batch: PlaylistSoundBatch): Promise<PlaylistRetryResult>
  importSoundCloudLikes(request: LikesImportRequest): Promise<LikesImportResult>
  cancelSoundCloudLikes(id: string): Promise<void>
  onSoundCloudLikesProgress(id: string, callback: (progress: LikesImportProgress) => void): () => void
  search(request: SearchRequest): Promise<SearchResult>
  cancelSearch(id: number): Promise<void>
  recommendations(mode: RecommendationRequest): Promise<RecommendationResult>
  hideRecommendation(key: TrackKey): Promise<void>
  recommendationPlaybackFailed(key: TrackKey): Promise<void>
  openChartSource(source: ChartSource['provider']): Promise<void>
  retainSoundCloud(ids: string[]): Promise<LibrarySnapshot>
  playlistCover(id: number): Promise<LibrarySnapshot | null>
  rescanFolders(id: number | null): Promise<BatchImportResult>
  openTrackSource(key: TrackKey): Promise<void>
  status(): Promise<StartupStatus>
  settings(): Promise<AppSettings | null>
  updateSettings(patch: SettingsPatch | 'reset' | 'reset-overlay'): Promise<AppSettings>
  transfer(kind: TransferKind, direction: TransferDirection): Promise<TransferResult>
  clearArtwork(): Promise<number>
  providerAccess(id: string, command: 'signIn' | 'signOut'): Promise<void>
  onLibraryChanged(listener: () => void): () => void
  importFile(): Promise<ImportResult>
  library(): Promise<LibrarySnapshot>
  updateLibrary(action: LibraryAction): Promise<{
    library: LibrarySnapshot; playlistId?: number; addedFavorites?: number; addedPlaylistTracks?: number; removedFavorites?: number; removedLocal?: number
  }>
  importFiles(): Promise<BatchImportResult>
  importFolders(): Promise<BatchImportResult>
  onDrop(callback: (event: DropEvent) => void): () => void
  fullscreen(active: boolean): Promise<void>
  audio(track: TrackKey): Promise<{ url: string; mime: string } | null>
  relocate(track: TrackKey): Promise<'updated' | 'cancelled' | 'failed'>
  cancelImport(): Promise<void>
  onImportProgress(callback: (progress: ImportProgress) => void): () => void
}

export interface CustomThemeUpdate { themes: CustomTheme[]; settings: AppSettings }
import type { NamedLayout } from './fullscreenLayout'
