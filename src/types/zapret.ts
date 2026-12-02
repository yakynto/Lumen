export type CheckStatus = 'pass' | 'warning' | 'error' | 'unknown'
export interface Check { label: string; status: CheckStatus; detail: string }
export type ServiceState = 'running' | 'stopped' | 'pending' | 'paused' | 'absent' | 'unknown'
export interface SystemState {
  service: ServiceState; driver: ServiceState; running: boolean | null; strategy: string | null
}
export interface FileInfo { state: 'present' | 'missing' | 'unreadable'; size: number | null; modified: number | null }
export interface FakeFile extends FileInfo { name: string; hash: string | null }
export interface NativeReport {
  at: number; kind: 'standard' | 'dpi' | 'unknown'; configs: number; counts: Record<string, number>
}
export interface Installation {
  version: string | null; profiles: string[]; profilesReadable: boolean
  game: { mode: 'disabled' | 'all' | 'tcp' | 'udp'; tcp: string; udp: string } | null
  ipset: 'none' | 'any' | 'loaded' | null; list: FileInfo; nativeAuto: boolean | null
  components: { name: string; state: FileInfo['state'] }[]
  fakes: FakeFile[]; fakesReadable: boolean; reports: NativeReport[]; reportsReadable: boolean
}
export interface ZapretPreferences { profile: string | null; autoCheck: boolean }
export interface ReleaseCheck {
  at: number; version: string | null; published: number | null; notes: string; error: string | null
}
export interface DiagnosticReport { at: number; duration: number; local: Check[]; soundcloud: Check[] }
export interface ZapretEvent { at: number; level: 'info' | 'warning' | 'error'; message: string }
export interface ZapretSnapshot {
  installation: Installation | null; location: 'selected' | 'service' | 'none'; system: SystemState
  hosts: FileInfo; prefs: ZapretPreferences; release: ReleaseCheck | null; newer: boolean | null
  history: DiagnosticReport[]; events: ZapretEvent[]; observedAt: number
}
export interface PlayerObservation { widget: CheckStatus; playback: CheckStatus; elapsed: number }
export interface ZapretAPI {
  snapshot(): Promise<ZapretSnapshot>
  chooseFolder(): Promise<boolean>
  selectProfile(profile: string | null): Promise<void>
  autoCheck(enabled: boolean): Promise<void>
  reset(): Promise<void>
  checkUpdates(): Promise<void>
  diagnose(observation: PlayerObservation): Promise<void>
  clearLog(): Promise<void>
  exportReport(at: number): Promise<boolean>
  onNotice(listener: (message: string) => void): () => void
}
export const zapretChannels = {
  snapshot: 'zapret:snapshot', chooseFolder: 'zapret:choose-folder', selectProfile: 'zapret:select-profile',
  autoCheck: 'zapret:auto-check', reset: 'zapret:reset', checkUpdates: 'zapret:check-updates',
  diagnose: 'zapret:diagnose', clearLog: 'zapret:clear-log', exportReport: 'zapret:export-report', notice: 'zapret:notice',
} as const
