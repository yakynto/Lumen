import type { ProviderInfo } from '../core/providers'

export const channels = { status: 'lumen:status', importFile: 'lumen:import-file' } as const

export interface StartupStatus {
  version: string
  trackCount: number
  providers: ProviderInfo[]
}

export type ImportResult =
  | { status: 'imported'; title: string }
  | { status: 'cancelled' }
  | { status: 'failed' }

export interface DesktopAPI {
  status(): Promise<StartupStatus>
  importFile(): Promise<ImportResult>
}
