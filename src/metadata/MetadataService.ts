import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { trackKey, type Track, type TrackKey } from '../types/track'
import type { MetadataCandidate, MetadataDetails, MetadataEdit, MetadataLabel, MetadataPreferences,
  MetadataProgress, MetadataSource, RecordingInfo } from '../types/metadata'
import { parseRecording, rankMetadata } from './matching'
import type { MetadataProvider } from './providers'

interface Job {
  track: Track
  reason: 'player' | 'manual' | 'batch'
  controller: AbortController
  finish(): void
  done: Promise<void>
}

export function parseMetadataEdit(input: unknown): MetadataEdit {
  if (input === 'restore' || input === 'auto') return input
  if (typeof input !== 'object' || !input || Array.isArray(input)) throw new Error('Invalid metadata edit')
  const field = (name: string) => {
    const value = (input as Record<string, unknown>)[name]
    if (typeof value !== 'string' || value.length > 1000 || !value.trim() || /[\u0000-\u001f]/u.test(value)) {
      throw new Error('Invalid metadata field')
    }
    return value.trim()
  }
  if ('choice' in input) return { choice: field('choice') }
  return { title: field('title'), artist: field('artist'), original: field('original'),
    ...('originalArtist' in input ? { originalArtist: field('originalArtist') } : {}) }
}

const digest = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex')
const day = 86_400_000

export class MetadataService {
  private readonly index = new Map<string, RecordingInfo>()
  private readonly queue: Job[] = []
  private readonly jobs = new Map<string, Job>()
  private active = 0
  private closed = false
  private batch = 0
  private progress: MetadataProgress = { total: 0, done: 0, running: false }

  constructor(private readonly db: DatabaseSync, private readonly providers: MetadataProvider[],
    private readonly preferences: () => MetadataPreferences,
    private readonly changed: (label: MetadataLabel | null) => void = () => {}) {
    this.reload()
  }

  private reload() {
    this.index.clear()
    for (const row of this.db.prepare('SELECT * FROM resolved_metadata').all()) {
      this.index.set(trackKey({ providerId: String(row.provider_id), trackId: String(row.track_id) }),
        JSON.parse(String(row.info)) as RecordingInfo)
    }
  }

  private label(key: TrackKey, info?: RecordingInfo): MetadataLabel {
    return { providerId: key.providerId, trackId: key.trackId, artist: info?.artist ?? null, title: info?.title ?? null,
      lyricsKey: info ? digest(info) : '' }
  }

  labels() {
    return [...this.index].map(([key, info]) => {
      const [providerId, trackId] = JSON.parse(key) as [string, string]
      return this.label({ providerId, trackId }, info)
    })
  }

  private refresh(track: Track) {
    const before = this.index.get(trackKey(track))
    const row = this.db.prepare('SELECT info FROM resolved_metadata WHERE provider_id=? AND track_id=?')
      .get(track.providerId, track.trackId)
    const info = row ? JSON.parse(String(row.info)) as RecordingInfo : undefined
    if (info) this.index.set(trackKey(track), info)
    else this.index.delete(trackKey(track))
    if (JSON.stringify(before) !== JSON.stringify(info)) this.changed(this.label(track, info))
  }

  details(track: Track): MetadataDetails {
    const row = this.db.prepare('SELECT * FROM track_metadata WHERE provider_id=? AND track_id=?')
      .get(track.providerId, track.trackId)
    return { raw: track, candidates: JSON.parse(String(row?.candidates ?? '[]')) as MetadataCandidate[],
      failed: JSON.parse(String(row?.failed ?? '[]')) as MetadataSource[],
      checked: row?.checked ? Number(row.checked) : null,
      manual: row?.manual ? JSON.parse(String(row.manual)) as RecordingInfo | 'raw' : null,
      current: this.index.get(trackKey(track)) ?? null, pending: this.jobs.has(trackKey(track)) }
  }

  edit(track: Track, edit: MetadataEdit) {
    let value: MetadataDetails['manual']
    if (edit === 'restore') value = 'raw'
    else if (edit === 'auto') value = null
    else if ('choice' in edit) {
      const found = this.details(track).candidates.find(candidate => JSON.stringify(candidate.ids) === edit.choice)
      if (!found) throw new Error('Metadata candidate expired')
      value = found
    } else {
      const current = this.index.get(trackKey(track))
      const sameRecording = current && edit.artist === current.artist && edit.title === current.title
      value = { ...(sameRecording ? current : { ids: {} }), artist: edit.artist, title: edit.title, original: edit.original }
      if (edit.originalArtist) value.originalArtist = edit.originalArtist
      else delete value.originalArtist
      if (edit.original !== current?.original) delete value.originalLink
    }
    this.db.prepare('INSERT INTO track_metadata(provider_id,track_id,manual) VALUES (?,?,?) ' +
      'ON CONFLICT(provider_id,track_id) DO UPDATE SET manual=excluded.manual')
      .run(track.providerId, track.trackId, value === null ? null : JSON.stringify(value))
    this.refresh(track)
    return this.details(track)
  }

  forWave<T extends Track>(track: T): T {
    const info = this.preferences().wave && this.index.get(trackKey(track))
    if (!info) return track
    return { ...track, artist: info.artist, title: info.title, album: info.album ?? track.album,
      metadata: { ...track.metadata, artistCredit: info.artist, originalTitle: info.original,
        ...(info.originalArtist ? { originalArtist: info.originalArtist } : {}),
        ...(info.genre ? { genre: info.genre } : {}) } }
  }

  forLyrics(track: Track): RecordingInfo | undefined {
    return this.preferences().lyrics ? this.index.get(trackKey(track)) : undefined
  }

  focus(track: Track | null) {
    for (const [key, job] of this.jobs) {
      if (job.reason === 'player' && (!track || key !== trackKey(track))) job.controller.abort()
    }
    if (track?.providerId === 'soundcloud' && this.preferences().automatic) void this.enqueue(track, 'player')
  }

  enqueue(track: Track, reason: Job['reason']) {
    if (this.closed) return Promise.resolve()
    const key = trackKey(track)
    const existing = this.jobs.get(key)
    if (existing && !existing.controller.signal.aborted) {
      if (reason === 'manual') existing.reason = reason
      return existing.done
    }
    if (reason === 'player' && this.details(track).manual !== null) return Promise.resolve()
    let finish!: () => void
    const done = new Promise<void>(resolve => { finish = resolve })
    const job = { track, reason, controller: new AbortController(), finish, done }
    this.jobs.set(key, job)
    if (reason === 'batch') this.queue.push(job)
    else this.queue.unshift(job)
    this.pump()
    return done
  }

  private pump() {
    while (this.queue.length && this.active < 2) {
      const job = this.queue.shift()!
      const key = trackKey(job.track)
      this.active++
      void this.run(job).catch(error => {
        if (!job.controller.signal.aborted) console.warn('Metadata lookup failed', error)
      }).finally(() => {
        if (this.jobs.get(key) === job) this.jobs.delete(key)
        this.active--
        job.finish()
        this.pump()
      })
    }
  }

  private async run({ track, controller, reason }: Job) {
    controller.signal.throwIfAborted()
    const prefs = this.preferences()
    const sources = this.providers.filter(source => prefs[source.id])
    if (!sources.length) return
    const query = parseRecording(track)
    const signature = digest([query, sources.map(p => p.id)])
    const cached = this.db.prepare('SELECT signature,expires,automatic FROM track_metadata WHERE provider_id=? AND track_id=?')
      .get(track.providerId, track.trackId)
    if (reason === 'player' && cached?.signature === signature && Number(cached.expires) > Date.now()) return
    const rows: RecordingInfo[] = []
    const failed: MetadataSource[] = []
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(22000)])
    const pending = sources.slice()
    const worker = async () => {
      while (pending.length) {
        const source = pending.shift()!
        try {
          signal.throwIfAborted()
          rows.push(...await source.search(query, signal))
        } catch { failed.push(source.id) }
      }
    }
    await Promise.all([worker(), worker()])
    controller.signal.throwIfAborted()
    const candidates = rankMetadata(query, rows)
    const best = candidates[0]?.confidence === 'high' ? candidates[0] : null
    if (best) {
      for (const source of sources) {
        if (!source.enrich || !best.ids[source.id]) continue
        try { Object.assign(best, await source.enrich(best, signal)) } catch { failed.push(source.id) }
      }
    }
    controller.signal.throwIfAborted()
    const now = Date.now()
    const expiry = now + (failed.length ? (best ? day : 30 * 60_000) : best ? 30 * day : 3 * day)
    const automatic = best ? JSON.stringify(best) : failed.length && cached?.signature === signature ?
      cached.automatic ?? null : null
    this.db.prepare('INSERT INTO track_metadata(provider_id,track_id,signature,checked,expires,candidates,failed,automatic) ' +
      'VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(provider_id,track_id) DO UPDATE SET signature=excluded.signature,' +
      'checked=excluded.checked,expires=excluded.expires,candidates=excluded.candidates,failed=excluded.failed,automatic=excluded.automatic')
      .run(track.providerId, track.trackId, signature, now, expiry, JSON.stringify(candidates), JSON.stringify(failed), automatic)
    this.refresh(track)
  }

  status() { return { ...this.progress } }

  recheck(tracks: TrackKey[], read: (key: TrackKey) => Track | undefined) {
    if (this.progress.running) return this.status()
    const token = ++this.batch
    this.progress = { total: tracks.length, done: 0, running: true }
    const next = async () => {
      for (const key of tracks) {
        if (token !== this.batch) return
        const track = read(key)
        if (track) await this.enqueue(track, 'batch')
        if (token !== this.batch) return
        this.progress.done++
        if (this.progress.done % 10 === 0) await new Promise(resolve => setImmediate(resolve))
      }
      if (token === this.batch) this.progress.running = false
    }
    void next().catch(error => {
      if (token === this.batch) this.progress.running = false
      console.warn('Metadata batch failed', error)
    })
    return this.status()
  }

  cancel(all = false) {
    this.batch++
    this.progress.running = false
    for (const job of this.jobs.values()) if (all || job.reason === 'batch') job.controller.abort()
  }

  clear() {
    this.cancel(true)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.exec('DELETE FROM track_metadata WHERE manual IS NULL; UPDATE track_metadata SET signature=NULL,' +
        'checked=NULL,expires=NULL,automatic=NULL,candidates=NULL,failed=NULL; COMMIT')
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
    this.reload()
    this.changed(null)
  }

  close() {
    this.closed = true
    this.cancel(true)
  }
}
