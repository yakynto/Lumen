import { DatabaseSync } from 'node:sqlite'

export const migrations = [
  `CREATE TABLE tracks (
     provider_id TEXT NOT NULL,
     track_id TEXT NOT NULL,
     title TEXT NOT NULL,
     artist TEXT,
     album TEXT,
     duration_ms INTEGER CHECK (duration_ms >= 0),
     artwork TEXT,
     metadata TEXT NOT NULL CHECK (json_valid(metadata)),
     PRIMARY KEY (provider_id, track_id)
   ) STRICT;
   CREATE TABLE local_sources (
     provider_id TEXT NOT NULL CHECK (provider_id = 'local'),
     track_id TEXT NOT NULL,
     file_path TEXT NOT NULL UNIQUE,
     PRIMARY KEY (provider_id, track_id),
     FOREIGN KEY (provider_id, track_id) REFERENCES tracks(provider_id, track_id)
   ) STRICT;`,
] as const

export function migrate(db: DatabaseSync, steps: readonly string[] = migrations): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version)
    if (version > steps.length) throw new Error('Для этой медиатеки нужна более новая версия Lumen.')
    for (const [index, sql] of steps.entries()) {
      if (index < version) continue
      db.exec(sql)
      db.exec(`PRAGMA user_version = ${index + 1}`)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function openDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON')
    db.function('lumen_lower', { deterministic: true }, value => String(value).toLowerCase())
    migrate(db)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
