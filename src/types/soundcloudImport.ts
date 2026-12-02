import type { WidgetPlaylistSound } from '../providers/soundcloud/metadata'

export interface PlaylistSoundBatch { total: number; sounds: WidgetPlaylistSound[] }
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
