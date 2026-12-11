import type { Track, TrackKey } from './track'

export interface LibraryTrack extends Track {
  readonly searchOnly?: boolean
  readonly addedOrder: number | null
  readonly favorite: boolean
  readonly likedAt: number | null
  readonly likeOrder: number | null
  readonly missing: boolean
  readonly lastPlayed: number | null
  readonly listenCount?: number
}

export interface Playlist {
  readonly id: number
  readonly name: string
  readonly description: string
  readonly artwork: string | null
  readonly customCover: boolean
  readonly sourceUrl?: string
  readonly hasImportReport?: boolean
  readonly tracks: TrackKey[]
}

export const playlistCoverMaxBytes = 8 * 1024 * 1024

export interface LibrarySnapshot {
  searchRevision?: number
  tracks: LibraryTrack[]
  playlists: Playlist[]
  history: HistoryEntry[]
  historyEnabled: boolean
  folders: ImportFolder[]
}

export interface HistoryEntry {
  id: number
  track: TrackKey
  listenedAt: number
  qualified: boolean
}

export interface ImportFolder { id: number; name: string; missing: boolean }

export type LibraryAction =
  | { kind: 'favorite'; track: TrackKey; value: boolean }
  | { kind: 'removeFavorites'; tracks: TrackKey[] }
  | { kind: 'favoritePlaylist'; id: number }
  | { kind: 'createPlaylist'; name: string }
  | { kind: 'editPlaylist'; id: number; name: string; description: string }
  | { kind: 'deletePlaylist'; id: number }
  | { kind: 'resetPlaylistCover'; id: number }
  | { kind: 'removeHistory'; id: number }
  | { kind: 'forgetFolder'; id: number }
  | { kind: 'removeFolderTracks'; id: number }
  | { kind: 'movePlaylistTrack'; id: number; track: TrackKey; target: TrackKey }
  | { kind: 'clearHistory' }
  | { kind: 'historyEnabled'; value: boolean }
  | { kind: 'playlistTrack'; id: number; track: TrackKey; value: boolean }
  | { kind: 'addTracksToPlaylists'; playlistIds: number[]; tracks: TrackKey[]; newPlaylistName?: string; newPlaylistCover?: ArrayBuffer }
  | { kind: 'removeLocal'; track: TrackKey }
  | { kind: 'removeLocalTracks'; tracks: TrackKey[] }
  | { kind: 'removeAllLocalTracks' }
  | { kind: 'removeSoundCloud'; track: TrackKey }
  | { kind: 'played'; track: TrackKey }

export type BatchImportResult = {
  status: 'complete' | 'cancelled'
  imported: number
  failed: number
  duplicates?: number
}

export interface ImportProgress {
  processed: number
  imported: number
  failed: number
  duplicates: number
}

export type DropEvent = { pending: true } | { pending: false; result: BatchImportResult }
