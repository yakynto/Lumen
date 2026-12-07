import type { WidgetPlaylistSound } from '../providers/soundcloud/metadata'

export const playlistSkipReasons = [
  'missing-entry', 'incomplete', 'invalid-link', 'other-kind', 'non-public', 'embedding-restricted',
  'preview-only', 'playback-blocked', 'not-streamable', 'widget-timeout', 'duplicate',
] as const
export type PlaylistSkipReason = typeof playlistSkipReasons[number]

export interface PlaylistSkip {
  trackId: string | null
  title: string | null
  artist: string | null
  artwork: string | null
  url: string | null
  reason: PlaylistSkipReason
}

export interface SkippedPlaylistTrack extends PlaylistSkip { id: number }
export interface PlaylistImportReport { importId: string; count: number; skipped: SkippedPlaylistTrack[] }
export type PlaylistRetryResult =
  | { status: 'retried'; report: PlaylistImportReport }
  | { status: PlaylistImportProblem }
export type PlaylistRetryPreparation =
  | { status: 'ready'; url: string; token: string }
  | { status: 'invalid' | 'disabled' }

export function canRetryPlaylistTrack(track: PlaylistSkip): boolean {
  return Boolean(track.trackId || track.url) &&
    (track.reason === 'incomplete' || track.reason === 'invalid-link' || track.reason === 'widget-timeout')
}

export interface PlaylistSoundBatch { total: number; sounds: WidgetPlaylistSound[]; skipped?: PlaylistSkip[] }
export interface PlaylistImportProgress { processed: number; total: number }
export interface LikesImportProgress { processed: number; total: null }

export type PlaylistImportProblem = 'invalid' | 'private' | 'unavailable' | 'network' | 'disabled' |
  'empty' | 'no-tracks' | 'too-large' | 'timeout' | 'save-failed' | 'cancelled'

export type PlaylistImportResult =
  | { status: 'imported'; playlistId: number; count: number; skipped: number }
  | { status: 'existing'; playlistId: number; count: number }
  | { status: PlaylistImportProblem }

export type PlaylistPreparation = Extract<PlaylistImportResult, { status: 'existing' }> |
  { status: 'invalid' | 'private' | 'unavailable' | 'network' | 'disabled' } |
  { status: 'ready'; url: string; token: string }

export type LikesImportResult = PlaylistImportResult |
  { status: 'updated'; playlistId: number; count: number; skipped: number } |
  { status: 'api-token-required' | 'api-auth' | 'rate-limited' | 'invalid-response' }

export interface LikesImportRequest { id: string; link: string; playlistId: number | null }
