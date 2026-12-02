import type { DiagnosticReport, ZapretEvent } from '../types/zapret'
import type { ZapretSettings } from './ZapretSettings'

export class ZapretLogger {
  constructor(private readonly settings: ZapretSettings) {}
  event(level: ZapretEvent['level'], message: string) {
    const db = this.settings.db
    db.prepare('INSERT INTO events(at,level,message) VALUES(?,?,?)').run(Date.now(), level, message)
    db.exec('DELETE FROM events WHERE id <= (SELECT max(id)-200 FROM events)')
  }
  events(): ZapretEvent[] {
    return this.settings.db.prepare('SELECT at,level,message FROM events ORDER BY id DESC LIMIT 200').all() as unknown as ZapretEvent[]
  }
  clear() { this.settings.db.exec('DELETE FROM events') }
  save(report: DiagnosticReport) {
    const db = this.settings.db
    db.exec('BEGIN')
    try {
      db.prepare('INSERT INTO reports(value) VALUES(?)').run(JSON.stringify(report))
      db.exec('DELETE FROM reports WHERE id <= (SELECT max(id)-30 FROM reports)')
      const hasError = [...report.local, ...report.soundcloud].some(row => row.status === 'error')
      this.event(hasError ? 'error' : 'info', hasError ? 'Диагностика завершена с ошибками.' : 'Диагностический отчёт сохранён.')
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  history(): DiagnosticReport[] {
    return this.settings.db.prepare('SELECT value FROM reports ORDER BY id DESC LIMIT 30').all().map(row => JSON.parse(String(row.value)))
  }
}
