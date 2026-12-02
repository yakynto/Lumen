import { DatabaseSync } from 'node:sqlite'
import type { ReleaseCheck, ZapretPreferences } from '../types/zapret'

// Opening this optional database is lazy. A failure must never prevent the music library from opening.
export class ZapretSettings {
  private connection?: DatabaseSync
  constructor(private readonly path: string) {}
  get db() {
    if (this.connection) return this.connection
    const db = new DatabaseSync(this.path)
    try {
      db.exec('CREATE TABLE IF NOT EXISTS preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);' +
        'CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, level TEXT NOT NULL, message TEXT NOT NULL);' +
        'CREATE TABLE IF NOT EXISTS reports (id INTEGER PRIMARY KEY, value TEXT NOT NULL);')
      this.connection = db
      return db
    } catch (error) { db.close(); throw error }
  }
  private read<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value FROM preferences WHERE key=?').get(key)
    return row ? JSON.parse(String(row.value)) as T : fallback
  }
  set(key: 'root' | 'profile' | 'autoCheck' | 'release', value: string | boolean | ReleaseCheck | null) {
    this.db.prepare('INSERT OR REPLACE INTO preferences VALUES(?,?)').run(key, JSON.stringify(value))
  }
  get root() { return this.read<string | null>('root', null) }
  get release() { return this.read<ReleaseCheck | null>('release', null) }
  get prefs(): ZapretPreferences { return { profile: this.read('profile', null), autoCheck: this.read('autoCheck', false) } }
  reset() { this.db.exec("DELETE FROM preferences WHERE key IN ('root','profile','autoCheck')") }
  selectRoot(path: string) {
    this.db.exec('BEGIN')
    try { this.set('root', path); this.set('profile', null); this.db.exec('COMMIT') }
    catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  close() { this.connection?.close(); delete this.connection }
}
