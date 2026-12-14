import { afterEach, describe, expect, it, vi } from 'vitest'
import { readCollection, SoundCloudAudio } from '../src/providers/soundcloud/SoundCloudAudio'
import type { WidgetTransport } from '../src/providers/soundcloud/WidgetFrame'
import { fromWidget } from '../src/providers/soundcloud/metadata'
import { PlaybackEngine } from '../src/playback/PlaybackEngine'
import { publicLink } from '../src/providers/soundcloud/links'
import { TrackLibrary } from '../src/library/TrackLibrary'
import { openDatabase } from '../src/database/database'

const url = 'https://soundcloud.com/forss/flickermood'
const sound = { id: 42, title: 'Test', user: { username: 'Forss' }, duration: 60_000,
  artwork_url: 'https://i1.sndcdn.com/cover.jpg', permalink_url: url }
const track = fromWidget(sound)

class Frame implements WidgetTransport {
  receive: (type: string, value?: unknown) => void = () => {}
  open: WidgetTransport['open'] = (_link, _expected, receive) => { this.receive = receive }
  command = vi.fn()
  close = vi.fn()
}
async function setup() {
  const frame = new Frame()
  const emit = vi.fn()
  const adapter = new SoundCloudAudio(frame, emit, async () => url)
  const started = adapter.play(track, 500)
  await Promise.resolve()
  frame.receive('ready', [sound])
  await vi.waitFor(() => expect(frame.command).toHaveBeenCalledWith('play'))
  frame.receive('PLAY')
  await started
  return { frame, emit, adapter }
}
afterEach(() => { vi.useRealTimers() })

describe('SoundCloud widget sessions', () => {
  it('starts on PLAY, reports millisecond positions, seeks, changes volume and acknowledges pause and stop', async () => {
    const { frame, emit, adapter } = await setup()
    await adapter.setVolume(.23)
    expect(frame.command).toHaveBeenCalledWith('volume', 23)
    expect(frame.command).toHaveBeenCalledWith('seek', 500)
    frame.receive('PLAY_PROGRESS', 1250)
    expect(emit).toHaveBeenCalledWith({ type: 'time', position: 1250, duration: 60_000 })
    const pause = adapter.pause()
    frame.receive('PAUSE', 1350)
    frame.receive('pausedAck')
    await pause
    expect(emit).toHaveBeenCalledWith({ type: 'paused' })
    expect(emit).toHaveBeenCalledWith({ type: 'time', position: 1350, duration: 60_000, sample: false })
    frame.receive('FINISH')
    expect(emit).toHaveBeenCalledWith({ type: 'ended' })
    const stop = adapter.dispose()
    expect(frame.close).not.toHaveBeenCalled()
    frame.receive('stopped')
    await stop
    expect(frame.close).toHaveBeenCalledWith(false)
  })

  it('destroys a frame when stop is unconfirmed and discards late events', async () => {
    const { frame, adapter, emit } = await setup()
    vi.useFakeTimers()
    const stop = adapter.dispose()
    emit.mockClear()
    frame.receive('PLAY')
    frame.receive('FINISH')
    await vi.advanceTimersByTimeAsync(901)
    await stop
    expect(frame.close).toHaveBeenCalledWith(true)
    expect(emit).not.toHaveBeenCalled()
  })

  it('retains the requested position while the widget is still reporting pre-seek progress', async () => {
    const { frame, adapter, emit } = await setup()
    await adapter.seek(15_000)
    frame.receive('PLAY_PROGRESS', 1200)
    expect(emit).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'time', position: 1200 }))
    frame.receive('SEEK', 15_000)
    frame.receive('PLAY_PROGRESS', 15_100)
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'time', position: 15_000, discontinuity: true }))
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'time', position: 15_100 }))
    const stop = adapter.dispose()
    frame.receive('stopped')
    await stop
  })

  it('propagates offline, widget ERROR and readiness timeout without starting a track', async () => {
    vi.useFakeTimers()
    for (const reason of ['offline', 'error', 'timeout']) {
      const frame = new Frame()
      const reading = expect(readCollection(frame, url)).rejects.toThrow(reason === 'offline' ? /интернет/ : /SoundCloud/)
      if (reason === 'timeout') await vi.advanceTimersByTimeAsync(20_001)
      else frame.receive(reason)
      await reading
      expect(frame.close).toHaveBeenCalledWith(true)
      expect(frame.command).not.toHaveBeenCalled()
    }
  })

  it('reports buffering and error when an active stream stalls', async () => {
    vi.useFakeTimers()
    const { adapter, emit } = await setup()
    await vi.advanceTimersByTimeAsync(10_001)
    expect(emit).toHaveBeenCalledWith({ type: 'buffering' })
    await vi.advanceTimersByTimeAsync(20_001)
    expect(emit).toHaveBeenCalledWith({ type: 'error', message: expect.stringContaining('вовремя') })
    await adapter.dispose()
  })

  it('skips unreadable set entries and validates public links and artwork', async () => {
    const frame = new Frame()
    const reading = readCollection(frame, url)
    frame.receive('ready', [null, sound, { ...sound, id: 43, artwork_url: 'https://invalid.test/a' }])
    const tracks = await reading
    expect(tracks.map(s => s.id)).toEqual(['42','43'])
    expect(tracks[1]?.artwork_url).toBeNull()
    expect(publicLink('https://m.soundcloud.com/forss/sets/soulhack?utm_source=x')).toBe('https://soundcloud.com/forss/sets/soulhack')
    expect(() => publicLink(url + '?secret_token=private')).toThrow()
    expect(() => publicLink('https://soundcloud.com.example/a/b')).toThrow()
  })

  it('preserves favorite and playlist membership across imports and rolls back a partial collection', () => {
    const db = openDatabase(':memory:')
    try {
      const library = new TrackLibrary(db)
      const set = { url: 'https://soundcloud.com/forss/sets/test', name: 'forss / test' }
      const second = { ...track, trackId: '43' }
      library.saveCollection([track, second], set)
      library.apply({ kind: 'favorite', track, value: true })
      library.saveCollection([track, second], set)
      expect(library.snapshot().playlists.map(p => p.tracks.map(t => t.trackId))).toEqual([['42', '43']])
      expect(library.snapshot().tracks.find(t => t.trackId === '42')?.favorite).toBe(true)
      expect(() => library.saveCollection([{ ...track, durationMs: -1 }, { ...track, trackId: '44' }])).toThrow()
      expect(library.count()).toBe(2)
    } finally { db.close() }
  })

  it('cancels loading on a quick switch and ignores old READY after local audio starts', async () => {
    const frame = new Frame()
    const engine = new PlaybackEngine()
    engine.register('soundcloud', emit => new SoundCloudAudio(frame, emit, async () => url))
    const playLocal = vi.fn(async () => {})
    engine.register('local', () => ({ play: playLocal, resume: playLocal, pause: playLocal, dispose: playLocal }))
    const local = { ...track, providerId: 'local' }
    const first = engine.play(track, [track, local])
    await new Promise(resolve => setTimeout(resolve, 0))
    await engine.step(1)
    frame.receive('ready', [sound])
    frame.receive('error')
    await first
    expect(playLocal).toHaveBeenCalledTimes(1)
    expect(frame.close).toHaveBeenCalledWith(true)
    expect(engine.state().phase).toBe('Playing')
    expect(frame.command).not.toHaveBeenCalledWith('play')
  })
})
