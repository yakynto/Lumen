import type { ProviderInfo } from '../core/providers'
import type { BatchImportResult, DropEvent, ImportProgress, LibraryAction, LibrarySnapshot } from './library'
import type { TrackKey } from './track'
import type { WidgetSound } from '../providers/soundcloud/metadata'
import type { SearchRequest, SearchResult } from './search'
import type { AppSettings } from './settings'
import type { ZapretAPI } from './zapret'
import type { ChartSource, RecommendationRequest, RecommendationResult } from './recommendations'
import type { LikesImportProgress, LikesImportRequest, LikesImportResult, PlaylistImportResult, PlaylistPreparation, PlaylistSoundBatch } from './soundcloudImport'

export const channels = {
  status: 'lumen:status', importFile: 'lumen:import-file', library: 'lumen:library',
  updateLibrary: 'lumen:update-library', importFiles: 'lumen:import-files',
  importFolders: 'lumen:import-folders', drop: 'lumen:drop', fullscreen: 'lumen:fullscreen',
  audio: 'lumen:audio', relocate: 'lumen:relocate', cancelImport: 'lumen:cancel-import',
  importProgress: 'lumen:import-progress',
  importSoundCloud: 'lumen:import-soundcloud',
  prepareSoundCloudPlaylist: 'lumen:prepare-soundcloud-playlist', saveSoundCloudPlaylist: 'lumen:save-soundcloud-playlist',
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
  zapret: ZapretAPI
  importSoundCloud(link: string, sounds: WidgetSound[]): Promise<number>
  prepareSoundCloudPlaylist(link: string): Promise<PlaylistPreparation>
  saveSoundCloudPlaylist(token: string, batch: PlaylistSoundBatch): Promise<PlaylistImportResult>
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
  updateSettings(patch: Partial<AppSettings> | 'reset'): Promise<AppSettings>
  transfer(kind: TransferKind, direction: TransferDirection): Promise<TransferResult>
  clearArtwork(): Promise<number>
  providerAccess(id: string, command: 'signIn' | 'signOut'): Promise<void>
  onLibraryChanged(listener: () => void): () => void
  importFile(): Promise<ImportResult>
  library(): Promise<LibrarySnapshot>
  updateLibrary(action: LibraryAction): Promise<{
    library: LibrarySnapshot; playlistId?: number; addedFavorites?: number; addedPlaylistTracks?: number; removedFavorites?: number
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
