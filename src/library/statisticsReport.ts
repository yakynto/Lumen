import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import type { Activity, DayActivity, DayTrack, NamedRanking, StatisticsMetrics, StatisticsPeriod, StatisticsReport, TrackRanking } from '../types/statistics'
import { dayKey, shiftDay, statisticsStart } from './statisticsCalendar'

type Row = Record<string, SQLOutputValue>
const activity = (row?: Row): Activity => ({ ms: Number(row?.ms ?? 0), plays: Number(row?.plays ?? 0) })
const named = (row: Row): NamedRanking => ({ name: String(row.name), ...activity(row) })
const ranked = (row: Row): TrackRanking => ({
  providerId: String(row.provider_id), trackId: String(row.track_id), title: String(row.title),
  artist: row.artist as string | null, artwork: row.artwork as string | null, skips: Number(row.skips),
  ...activity(row),
})

function daily(db: DatabaseSync, from: string, until: string) {
  return db.prepare(`SELECT day, sum(ms) ms, sum(plays) plays FROM (
    SELECT day, sum(ms) ms, 0 plays FROM statistics_hours WHERE day>=? AND day<? GROUP BY day
    UNION ALL SELECT qualified_day, 0, count(*) FROM statistics_sessions
    WHERE qualified_day>=? AND qualified_day<? GROUP BY qualified_day
  ) GROUP BY day ORDER BY day`).all(from, until, from, until)
    .map(row => ({ day: String(row.day), ...activity(row) }))
}

// Resolve the labels at read time so old listening events remain immutable.
const metadataJoin = `LEFT JOIN resolved_metadata m USING(provider_id,track_id)`
const useMetadata = "coalesce((SELECT json_extract(value,'$.metadata.statistics') FROM app_preferences WHERE id=1),1)"
const label = (field: 'title' | 'artist' | 'genre', fallback: string) =>
  `coalesce(CASE WHEN ${useMetadata} THEN json_extract(m.info,'$.${field}') END,${fallback})`

function dailyLeaders(db: DatabaseSync, from: string, until: string): DayTrack[] {
  return db.prepare(`WITH appearances AS (
    SELECT qualified_day day,provider_id,track_id,${label('title', 's.title')} title,artwork,qualified_at,started_at,id,
      count(*) OVER (PARTITION BY qualified_day,provider_id,track_id) plays,
      row_number() OVER (PARTITION BY qualified_day,provider_id,track_id ORDER BY started_at DESC,id DESC) recency
    FROM statistics_sessions s ${metadataJoin} WHERE qualified_day>=? AND qualified_day<?
  ), leaders AS (
    SELECT *,row_number() OVER (PARTITION BY day ORDER BY plays DESC,qualified_at DESC,provider_id,track_id) rank
    FROM appearances WHERE recency=1
  )
  SELECT day,provider_id,track_id,title,artwork,plays FROM leaders WHERE rank=1 ORDER BY day`).all(from, until)
    .map(row => ({ day: String(row.day), providerId: String(row.provider_id), trackId: String(row.track_id),
      title: String(row.title), artwork: row.artwork as string | null, plays: Number(row.plays) }))
}

function selectPeriod(db: DatabaseSync, from: string, until: string) {
  db.exec('DROP TABLE IF EXISTS temp.statistics_period')
  db.prepare(`CREATE TEMP TABLE statistics_period AS
    WITH events AS (
      SELECT session_id id, sum(ms) ms, 0 plays, 0 skips, 0 completed, 0 known, 0 legacy
      FROM statistics_hours WHERE day>=? AND day<? GROUP BY session_id
      UNION ALL SELECT id, 0, 1, 0, 0, 0, id LIKE 'history-%'
        FROM statistics_sessions WHERE qualified_day>=? AND qualified_day<?
      UNION ALL SELECT id, 0, 0, outcome='skipped', outcome='completed', duration_ms>0 AND outcome IS NOT NULL, 0
        FROM statistics_sessions WHERE outcome_day>=? AND outcome_day<?
    ), rollup AS (
      SELECT id,sum(ms) ms,sum(plays) plays,sum(skips) skips,sum(completed) completed,
        sum(coalesce(known,0)) known,sum(legacy) legacy FROM events GROUP BY id
    )
    SELECT s.provider_id,s.track_id,${label('title', 's.title')} title,${label('artist', 's.artist')} artist,s.artwork,s.started_at,
      ${label('genre', "json_extract(s.metadata,'$.genre')")} genre,r.*
      FROM rollup r JOIN statistics_sessions s USING(id) ${metadataJoin}
  `).run(from, until, from, until, from, until)
}

const daysBetween = (from: string, until: string) => Math.round((Date.parse(until) - Date.parse(from)) / 86_400_000)

function metrics(db: DatabaseSync, days: DayActivity[], until: string): StatisticsMetrics {
  const unique = db.prepare(`SELECT count(DISTINCT json_array(provider_id,track_id)) tracks,
    count(DISTINCT CASE WHEN nullif(trim(artist),'') IS NOT NULL THEN lumen_lower(trim(artist)) END) artists
    FROM statistics_period WHERE plays>0`).get()
  const ms = days.reduce((sum, day) => sum + day.ms, 0)
  let longest = 0, streak = 0, consecutive = 0, last = ''
  for (const { day } of days) {
    consecutive = last && shiftDay(last, 1) === day ? consecutive + 1 : 1
    longest = Math.max(longest, consecutive)
    last = day
  }
  if (last === shiftDay(until, -1) || last === shiftDay(until, -2)) streak = consecutive
  return { ms, plays: days.reduce((sum, day) => sum + day.plays, 0), tracks: Number(unique?.tracks ?? 0),
    artists: Number(unique?.artists ?? 0), days: days.length, dailyMs: days.length ? ms / days.length : 0, streak, longest }
}

function trackRanking(db: DatabaseSync, skipped: boolean) {
  return db.prepare(`WITH totals AS (
    SELECT provider_id,track_id,sum(ms) ms,sum(plays) plays,sum(skips) skips
    FROM statistics_period GROUP BY provider_id,track_id
    HAVING ${skipped ? 'sum(skips)>0' : 'sum(plays)>0 OR sum(ms)>0'}
    ORDER BY ${skipped ? 'skips DESC,' : ''} plays DESC,ms DESC,provider_id,track_id LIMIT 10
  ), labels AS (
    SELECT provider_id,track_id,title,artist,artwork,
      row_number() OVER (PARTITION BY provider_id,track_id ORDER BY started_at DESC,id DESC) recency
    FROM statistics_period JOIN totals USING(provider_id,track_id)
  )
  SELECT totals.*,title,artist,artwork FROM totals JOIN labels USING(provider_id,track_id)
  WHERE recency=1 ORDER BY ${skipped ? 'skips DESC,' : ''} plays DESC,ms DESC,provider_id,track_id`).all().map(ranked)
}

export function statisticsReport(db: DatabaseSync, period: StatisticsPeriod, now = new Date()): StatisticsReport {
  const through = dayKey(now), until = shiftDay(through, 1)
  db.exec('BEGIN')
  try {
    const earliest = period === 'all' ? db.prepare(`SELECT min(day) day FROM (
      SELECT min(day) day FROM statistics_hours UNION ALL SELECT min(qualified_day) FROM statistics_sessions WHERE qualified_day IS NOT NULL
      UNION ALL SELECT min(outcome_day) FROM statistics_sessions WHERE outcome_day IS NOT NULL
    )`).get()?.day : null
    const from = period === 'all' ? (typeof earliest === 'string' && earliest < through ? earliest : through) : statisticsStart(period, through)
    let previous: StatisticsMetrics | null = null
    if (period !== 'all') {
      const length = daysBetween(from, until)
      const previousFrom = shiftDay(from, -length)
      selectPeriod(db, previousFrom, from)
      previous = metrics(db, daily(db, previousFrom, from), from)
    }
    selectPeriod(db, from, until)
    const days = daily(db, from, until)
    const current = metrics(db, days, until)
    const hours = Array.from({ length: 24 }, () => activity())
    for (const row of db.prepare(`SELECT hour,sum(ms) ms,sum(plays) plays FROM (
      SELECT hour,sum(ms) ms,0 plays FROM statistics_hours WHERE day>=? AND day<? GROUP BY hour
      UNION ALL SELECT qualified_hour,0,count(*) FROM statistics_sessions
        WHERE qualified_day>=? AND qualified_day<? GROUP BY qualified_hour
    ) GROUP BY hour`).all(from, until, from, until)) hours[Number(row.hour)] = activity(row)
    const artists = db.prepare(`SELECT min(trim(artist)) name,sum(ms) ms,sum(plays) plays
      FROM statistics_period WHERE nullif(trim(artist),'') IS NOT NULL AND (ms>0 OR plays>0)
      GROUP BY lumen_lower(trim(artist)) ORDER BY plays DESC,ms DESC,name LIMIT 10`).all().map(named)
    const genres = db.prepare(`WITH tags AS (
      SELECT p.id,min(trim(tag.value)) name,ms,plays FROM statistics_period p,
      json_each(CASE WHEN provider_id='local' THEN '[' || replace(json_quote(genre),',','","') || ']'
        ELSE json_array(genre) END) tag
      WHERE typeof(tag.value)='text' AND trim(tag.value)<>'' AND (ms>0 OR plays>0)
      GROUP BY p.id,lumen_lower(trim(tag.value))
    ) SELECT min(name) name,sum(ms) ms,sum(plays) plays FROM tags
      GROUP BY lumen_lower(name) ORDER BY plays DESC,ms DESC,name LIMIT 5`).all().map(named)
    const sources = db.prepare(`SELECT provider_id name,sum(ms) ms,sum(plays) plays FROM statistics_period
      GROUP BY provider_id HAVING sum(plays)>0 ORDER BY plays DESC,name`).all().map(named)
    const totals = db.prepare('SELECT sum(completed) completed,sum(known) known,sum(skips) skips,sum(legacy) legacy FROM statistics_period').get()
    const report = { range: { from, through }, metrics: current, previous, days, hours, artists, genres, sources,
      dayTracks: period === 'week' ? dailyLeaders(db, from, until) : [],
      tracks: trackRanking(db, false), skipped: trackRanking(db, true), legacy: Number(totals?.legacy ?? 0),
      outcomes: { completed: Number(totals?.completed ?? 0), known: Number(totals?.known ?? 0), skips: Number(totals?.skips ?? 0) } }
    db.exec('DROP TABLE temp.statistics_period; COMMIT')
    return report
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
