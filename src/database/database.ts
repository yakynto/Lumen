import { DatabaseSync } from 'node:sqlite'
import { win32 } from 'node:path'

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
  `ALTER TABLE tracks ADD COLUMN added_order INTEGER;
   ALTER TABLE tracks ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1));
   CREATE INDEX tracks_added_order ON tracks(added_order);
   CREATE TABLE playlists (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80)
   ) STRICT;
   CREATE TABLE playlist_tracks (
     id INTEGER PRIMARY KEY,
     playlist_id INTEGER NOT NULL REFERENCES playlists(id),
     provider_id TEXT NOT NULL,
     track_id TEXT NOT NULL,
     UNIQUE (playlist_id, provider_id, track_id),
     FOREIGN KEY (provider_id, track_id) REFERENCES tracks(provider_id, track_id)
   ) STRICT;
   CREATE TABLE artwork (
     hash TEXT PRIMARY KEY,
     mime TEXT NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
     bytes BLOB NOT NULL
   ) STRICT;`,
  `ALTER TABLE local_sources ADD COLUMN fingerprint TEXT;
   ALTER TABLE local_sources ADD COLUMN file_identity TEXT;
   ALTER TABLE local_sources ADD COLUMN media_type TEXT;
   CREATE INDEX local_fingerprint ON local_sources(fingerprint);
   ALTER TABLE tracks ADD COLUMN last_played INTEGER;`,
  `ALTER TABLE playlists ADD COLUMN source_url TEXT;
   CREATE UNIQUE INDEX playlists_source_url ON playlists(source_url) WHERE source_url IS NOT NULL;`,
  `ALTER TABLE playlists ADD COLUMN description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 1000);
   ALTER TABLE playlists ADD COLUMN cover_hash TEXT REFERENCES artwork(hash);
   ALTER TABLE playlist_tracks ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
   UPDATE playlist_tracks SET position=id;
   CREATE INDEX playlist_order ON playlist_tracks(playlist_id, position);
   CREATE TRIGGER playlist_append AFTER INSERT ON playlist_tracks WHEN NEW.position=0 BEGIN
     UPDATE playlist_tracks SET position=(SELECT coalesce(max(position),0)+1 FROM playlist_tracks WHERE playlist_id=NEW.playlist_id)
     WHERE id=NEW.id;
   END;
   CREATE TABLE listening_history (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     provider_id TEXT NOT NULL, track_id TEXT NOT NULL, listened_at INTEGER NOT NULL,
     qualified INTEGER NOT NULL DEFAULT 1 CHECK(qualified IN (0,1)),
     FOREIGN KEY(provider_id,track_id) REFERENCES tracks(provider_id,track_id) ON DELETE CASCADE
   ) STRICT;
   CREATE INDEX history_track ON listening_history(provider_id,track_id,listened_at);
   INSERT INTO listening_history(provider_id,track_id,listened_at,qualified)
     SELECT provider_id,track_id,last_played,0 FROM tracks WHERE last_played IS NOT NULL;
   CREATE TABLE library_settings (id INTEGER PRIMARY KEY CHECK(id=1), history_enabled INTEGER NOT NULL CHECK(history_enabled IN (0,1))) STRICT;
   INSERT INTO library_settings VALUES(1,1);
   CREATE TABLE import_folders (
     id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL COLLATE NOCASE UNIQUE
   ) STRICT;`,
  `CREATE TABLE app_preferences (
     id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL CHECK(json_valid(value))
   ) STRICT;`,
  `CREATE TABLE recommendation_cache (
     key TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, value TEXT NOT NULL CHECK(json_valid(value))
   ) STRICT;
   CREATE TABLE audio_features (
     provider_id TEXT NOT NULL, track_id TEXT NOT NULL, version TEXT NOT NULL,
     value TEXT NOT NULL CHECK(json_valid(value)), PRIMARY KEY(provider_id,track_id),
     FOREIGN KEY(provider_id,track_id) REFERENCES tracks(provider_id,track_id) ON DELETE CASCADE
   ) STRICT;
   CREATE TABLE recommendation_feedback (
     provider_id TEXT NOT NULL, track_id TEXT NOT NULL, recording TEXT NOT NULL,
     value TEXT NOT NULL CHECK(json_valid(value)), PRIMARY KEY(provider_id,track_id)
   ) STRICT;`,
  `ALTER TABLE playlists ADD COLUMN source_artwork TEXT;`,
  `ALTER TABLE playlists ADD COLUMN import_report TEXT CHECK(json_valid(import_report));`,
  `ALTER TABLE tracks ADD COLUMN liked_at INTEGER;
   ALTER TABLE tracks ADD COLUMN like_order INTEGER;
   CREATE INDEX tracks_like_order ON tracks(like_order) WHERE like_order IS NOT NULL;`,
  `CREATE TABLE custom_themes (id TEXT PRIMARY KEY, value TEXT NOT NULL CHECK(json_valid(value))) STRICT;`,
  `CREATE TABLE statistics_sessions (
     id TEXT PRIMARY KEY, seq INTEGER NOT NULL DEFAULT 0,
     provider_id TEXT NOT NULL, track_id TEXT NOT NULL,
     title TEXT NOT NULL, artist TEXT, album TEXT, artwork TEXT,
     metadata TEXT NOT NULL CHECK(json_valid(metadata)),
     duration_ms INTEGER, started_at INTEGER NOT NULL, total_ms INTEGER NOT NULL DEFAULT 0,
     qualified_at INTEGER, qualified_day TEXT, qualified_hour INTEGER,
     outcome TEXT, outcome_at INTEGER, outcome_day TEXT
   ) STRICT;
   CREATE INDEX statistics_qualified ON statistics_sessions(qualified_day) WHERE qualified_day IS NOT NULL;
   CREATE INDEX statistics_outcome ON statistics_sessions(outcome_day) WHERE outcome_day IS NOT NULL;
   CREATE INDEX statistics_artwork ON statistics_sessions(artwork) WHERE artwork IS NOT NULL;
   CREATE TABLE statistics_hours (
     session_id TEXT NOT NULL REFERENCES statistics_sessions(id) ON DELETE CASCADE,
     day TEXT NOT NULL, hour INTEGER NOT NULL, ms INTEGER NOT NULL CHECK(ms > 0),
     PRIMARY KEY (day,hour,session_id)
   ) STRICT, WITHOUT ROWID;
   CREATE INDEX statistics_hours_session ON statistics_hours(session_id);
   INSERT INTO statistics_sessions(id,provider_id,track_id,title,artist,album,artwork,metadata,duration_ms,
     started_at,qualified_at,qualified_day,qualified_hour)
   SELECT 'history-' || h.id,h.provider_id,h.track_id,t.title,t.artist,t.album,t.artwork,t.metadata,t.duration_ms,
     h.listened_at,h.listened_at,date(h.listened_at / 1000,'unixepoch','localtime'),
     CAST(strftime('%H',h.listened_at / 1000,'unixepoch','localtime') AS INTEGER)
   FROM listening_history h JOIN tracks t USING (provider_id,track_id) WHERE h.qualified=1;`,
  `CREATE TABLE wave_profile (
     id INTEGER PRIMARY KEY CHECK(id=1),
     updated_at INTEGER NOT NULL,
     value TEXT NOT NULL CHECK(json_valid(value))
   ) STRICT;`,
  `CREATE TABLE wave_learning (id INTEGER PRIMARY KEY CHECK(id=1), reset_at INTEGER NOT NULL) STRICT;
   CREATE TABLE wave_signals (
     provider_id TEXT NOT NULL, track_id TEXT NOT NULL, kind TEXT NOT NULL, event TEXT NOT NULL, at INTEGER NOT NULL,
     PRIMARY KEY(provider_id,track_id,kind,event)
   ) STRICT, WITHOUT ROWID;
   CREATE INDEX wave_signals_recent ON wave_signals(at DESC);
   CREATE UNIQUE INDEX wave_listening_outcome ON wave_signals(provider_id,track_id,event)
     WHERE kind IN ('complete','majority','skip');
   CREATE TABLE wave_dislikes (
     provider_id TEXT NOT NULL, track_id TEXT NOT NULL, recording TEXT NOT NULL,
     PRIMARY KEY(provider_id,track_id)
   ) STRICT, WITHOUT ROWID;
   CREATE INDEX wave_statistics_track ON statistics_sessions(provider_id,track_id,qualified_at)
     WHERE qualified_at IS NOT NULL;`,
  `CREATE TABLE wave_settings (
     id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL CHECK(json_valid(value))
   ) STRICT;`,
  `ALTER TABLE statistics_sessions ADD COLUMN media_ms INTEGER CHECK(media_ms >= 0);`,
  `CREATE TABLE track_lyrics (
     provider_id TEXT NOT NULL, track_id TEXT NOT NULL,
     offset_ms INTEGER NOT NULL DEFAULT 0 CHECK(offset_ms BETWEEN -30000 AND 30000),
     format TEXT CHECK(format IN ('txt','lrc')), content TEXT,
     CHECK((format IS NULL) = (content IS NULL)),
     PRIMARY KEY(provider_id,track_id),
     FOREIGN KEY(provider_id,track_id) REFERENCES tracks(provider_id,track_id) ON DELETE CASCADE
   ) STRICT, WITHOUT ROWID;
   CREATE TABLE lyrics_lookup_cache (
     provider TEXT NOT NULL, signature TEXT NOT NULL,
     status TEXT NOT NULL CHECK(status IN ('not-found','instrumental')), expires_at INTEGER NOT NULL,
     PRIMARY KEY(provider,signature)
   ) STRICT, WITHOUT ROWID;
   CREATE INDEX lyrics_lookup_expiry ON lyrics_lookup_cache(expires_at);`,
  `CREATE TABLE lyrics_recognition (
     provider_id TEXT NOT NULL CHECK(provider_id='local'), track_id TEXT NOT NULL,
     file_identity TEXT NOT NULL, language TEXT NOT NULL, lines TEXT NOT NULL CHECK(json_valid(lines)),
     PRIMARY KEY(provider_id,track_id),
     FOREIGN KEY(provider_id,track_id) REFERENCES tracks(provider_id,track_id) ON DELETE CASCADE
   ) STRICT, WITHOUT ROWID;
   CREATE TABLE lyrics_recognition_settings (
     id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL CHECK(json_valid(value))
   ) STRICT;`,
  `CREATE TABLE lyrics_provider_cache (
     source TEXT NOT NULL, signature TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
     searched_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
     PRIMARY KEY(source,signature)
   ) STRICT, WITHOUT ROWID;
   CREATE INDEX lyrics_provider_expiry ON lyrics_provider_cache(expires_at);
   CREATE TABLE lyrics_variant_preferences (
     provider_id TEXT NOT NULL, track_id TEXT NOT NULL, variant TEXT NOT NULL,
     offset_ms INTEGER CHECK(offset_ms BETWEEN -30000 AND 30000),
     PRIMARY KEY(provider_id,track_id,variant),
     FOREIGN KEY(provider_id,track_id) REFERENCES tracks(provider_id,track_id) ON DELETE CASCADE
   ) STRICT, WITHOUT ROWID;
   CREATE TABLE lyrics_selected_variant (
     provider_id TEXT NOT NULL, track_id TEXT NOT NULL, variant TEXT NOT NULL,
     query TEXT CHECK(json_valid(query)),
     PRIMARY KEY(provider_id,track_id),
     FOREIGN KEY(provider_id,track_id) REFERENCES tracks(provider_id,track_id) ON DELETE CASCADE
   ) STRICT, WITHOUT ROWID;
   CREATE TABLE lyrics_personal (
     provider_id TEXT NOT NULL, track_id TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
     PRIMARY KEY(provider_id,track_id),
     FOREIGN KEY(provider_id,track_id) REFERENCES tracks(provider_id,track_id) ON DELETE CASCADE
   ) STRICT, WITHOUT ROWID;`,
  `CREATE TABLE track_metadata (
     provider_id TEXT NOT NULL, track_id TEXT NOT NULL,
     signature TEXT, checked INTEGER, expires INTEGER,
     candidates TEXT CHECK(json_valid(candidates)), failed TEXT CHECK(json_valid(failed)),
     automatic TEXT CHECK(json_valid(automatic)), manual TEXT CHECK(json_valid(manual)),
     PRIMARY KEY(provider_id,track_id)
   ) STRICT, WITHOUT ROWID;
   CREATE VIEW resolved_metadata AS
     SELECT provider_id, track_id, coalesce(manual, automatic) AS info FROM track_metadata
     WHERE coalesce(manual, automatic) IS NOT NULL AND json_type(coalesce(manual, automatic))='object';`,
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
    db.function('lumen_basename', { deterministic: true }, value => typeof value === 'string' ? win32.basename(value) : null)
    migrate(db)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
