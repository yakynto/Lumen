import { describe, expect, it, vi } from 'vitest'
import { PlaybackEngine, currentTrack } from '../src/playback/PlaybackEngine'
import type { PlaybackAdapter, PlaybackEvent } from '../src/playback/PlaybackAdapter'
import { saveSession, restoreSession } from '../src/playback/session'
import type { Track } from '../src/types/track'

function track(providerId: string, trackId: string): Track {
  return { providerId, trackId, title: providerId + trackId, artist: null, durationMs: 10_000,
    album: null, artwork: null, metadata: {} }
}
const a = track('first', '1')
const b = track('second', '1')
const c = track('first', '2')
const d = track('second', '2')
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

it('updates the live speed without reloading and reapplies it after an unsupported provider', async () => {
  const engine = new PlaybackEngine()
  const setSpeed = vi.fn()
  const load = vi.fn(async () => {})
  const inert = { play: load, resume: async () => {}, pause: async () => {}, dispose: async () => {} }
  let emit!: (event: PlaybackEvent) => void
  engine.register('first', listener => { emit = listener; return { ...inert, setSpeed } }, true)
  engine.register('second', () => inert)
  expect(engine.supportsSpeed(a.providerId)).toBe(true)
  expect(engine.supportsSpeed(b.providerId)).toBe(false)
  engine.configureSpeed(0.85, true)
  await engine.play(a, [a, b, c])
  emit({ type: 'time', position: 2400, duration: 10_000 })
  expect(setSpeed).toHaveBeenLastCalledWith(0.85, true)
  engine.configureSpeed(1.75, false)
  expect(setSpeed).toHaveBeenLastCalledWith(1.75, false)
  expect(engine.state()).toMatchObject({ position: 2400, phase: 'Playing', playbackRate: 1.75 })
  expect(load).toHaveBeenCalledTimes(1)
  await engine.step(1)
  expect(setSpeed).toHaveBeenCalledTimes(2)
  expect(engine.state().playbackRate).toBe(1)
  await engine.step(1)
  expect(setSpeed).toHaveBeenCalledTimes(3)
  expect(setSpeed).toHaveBeenLastCalledWith(1.75, false)
  expect(engine.state().playbackRate).toBe(1.75)
})
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

// Test-only provider. Delays are controlled by the test, including the stop acknowledgement.
class MockProvider {
  readonly sessions: { emit: (event: PlaybackEvent) => void; adapter: PlaybackAdapter }[] = []
  opening: Promise<void> = Promise.resolve()
  closing: Promise<void> = Promise.resolve()
  failure: Error | undefined
  constructor(readonly id: string, readonly log: string[]) {}
  create = (emit: (event: PlaybackEvent) => void) => {
    let closed = false
    const adapter: PlaybackAdapter = {
      play: async (track, position) => {
        this.log.push('load ' + this.id + ':' + track.trackId + '@' + position)
        await this.opening
        if (this.failure) throw this.failure
        if (!closed) this.log.push('play ' + this.id)
      },
      resume: async () => { this.log.push('resume ' + this.id) },
      pause: async () => { this.log.push('pause ' + this.id) },
      seek: async ms => { this.log.push('seek ' + ms) },
      setVolume: async volume => { this.log.push('volume ' + volume) },
      dispose: async () => {
        closed = true
        await this.closing
        this.log.push('stopped ' + this.id)
      },
    }
    this.sessions.push({ emit, adapter })
    return adapter
  }
  emit(event: PlaybackEvent) { this.sessions.at(-1)!.emit(event) }
}
function setup() {
  const log: string[] = []
  const played = vi.fn()
  const engine = new PlaybackEngine(played, () => 0)
  const first = new MockProvider('first', log)
  const second = new MockProvider('second', log)
  engine.register(first.id, first.create)
  engine.register(second.id, second.create)
  return { engine, first, second, played, log }
}

describe('PlaybackEngine', () => {
  it('resumes when the previous pause acknowledgement arrives after the new request', async () => {
    const { engine, first } = setup()
    await engine.play(a)
    const acknowledged = deferred()
    first.sessions[0]!.adapter.pause = async () => {
      await acknowledged.promise
      first.emit({ type: 'paused' })
    }
    const pause = engine.pause()
    const resume = engine.resume()
    acknowledged.resolve()
    await Promise.all([pause, resume])
    expect(engine.state().phase).toBe('Playing')
  })
  it('waits for stop, coalesces rapid switches and ignores callbacks from released sessions', async () => {
    const { engine, first, second, log, played } = setup()
    const opened = deferred()
    const stopped = deferred()
    first.opening = opened.promise
    first.closing = stopped.promise
    const old = engine.play(a)
    await tick()
    const superseded = engine.play(c)
    const latest = engine.play(b)
    await tick()
    expect(second.sessions).toHaveLength(0)
    stopped.resolve()
    await latest
    first.emit({ type: 'ended' })
    first.emit({ type: 'error', message: 'late' })
    first.emit({ type: 'time', position: 77, duration: 80 })
    opened.resolve()
    await Promise.all([old, superseded])
    expect(played.mock.calls).toEqual([[b]])
    expect(log.indexOf('stopped first')).toBeLessThan(log.indexOf('play second'))
    expect(engine.state()).toMatchObject({ phase: 'Playing', position: 0, error: '' })
  })

  it('handles repeated actions, buffering, seek, mute, resume and a pause during loading', async () => {
    const { engine, first, log } = setup()
    await engine.play(a)
    first.emit({ type: 'buffering' })
    expect(engine.state().phase).toBe('Buffering')
    await Promise.all([engine.pause(), engine.pause()])
    first.emit({ type: 'playing' })
    expect(engine.state().phase).toBe('Paused')
    await Promise.all([engine.resume(), engine.resume()])
    expect(log.filter(value => value === 'resume first')).toHaveLength(1)
    await engine.seek(6500)
    engine.setVolume(.33)
    engine.mute()
    await tick()
    expect(log).toContain('seek 6500')
    expect(log.at(-1)).toBe('volume 0')
    engine.mute()
    await tick()
    expect(log.at(-1)).toBe('volume 0.33')
    const opening = deferred()
    first.opening = opening.promise
    const start = engine.play(c)
    await tick()
    await engine.pause()
    opening.resolve()
    await start
    expect(engine.state().phase).toBe('Paused')
  })

  it('supports duplicate occurrences, play-next, reorder, removal and clear', async () => {
    const { engine, log } = setup()
    await engine.play(a, [a, c])
    engine.enqueue(a)
    engine.enqueue(b, true)
    const [one, two, three, four] = engine.state().queue.map(item => item.id)
    expect(new Set([one, two, three, four]).size).toBe(4)
    engine.move(four!, three!)
    engine.remove(three!)
    await engine.step(1)
    expect(currentTrack(engine.state())).toEqual(b)
    engine.remove(one!)
    expect(engine.state().active).toBe(two)
    engine.clear()
    await tick()
    expect(engine.state()).toMatchObject({ phase: 'Idle', active: null, queue: [] })
    expect(log.at(-1)).toBe('stopped second')
  })

  it('shuffles once per traversal, preserves the current item and restores manual order', async () => {
    const { engine } = setup()
    await engine.play(a, [a,b,c,d])
    const ids = engine.state().queue.map(entry => entry.id)
    engine.toggleShuffle()
    expect(engine.state().active).toBe(ids[0])
    const shuffled = engine.state().queue.map(entry => entry.id)
    expect(new Set(shuffled)).toEqual(new Set(ids))
    expect(shuffled).not.toEqual(ids)
    for (const id of shuffled.slice(1)) { await engine.step(1); expect(engine.state().active).toBe(id) }
    engine.toggleShuffle()
    expect(engine.state().queue.map(entry => entry.id)).toEqual(ids)
  })

  it('advances across providers, ends at the boundary, repeats one and wraps all in both directions', async () => {
    const { engine, first, second } = setup()
    await engine.play(a, [a,b])
    first.emit({ type: 'ended' })
    await tick()
    expect(currentTrack(engine.state())).toEqual(b)
    second.emit({ type: 'ended' })
    expect(engine.state().phase).toBe('Ended')
    engine.toggleRepeat()
    await engine.resume()
    second.emit({ type: 'ended' })
    await tick()
    expect(engine.state().phase).toBe('Playing')
    expect(currentTrack(engine.state())).toEqual(b)
    engine.toggleRepeat()
    second.emit({ type: 'ended' })
    await tick()
    expect(currentTrack(engine.state())).toEqual(a)
    await engine.step(-1)
    expect(currentTrack(engine.state())).toEqual(b)
  })

  it('restores queue occurrence, shuffle, repeat, mute and position without creating an adapter', async () => {
    const { engine, first } = setup()
    await engine.play(a, [b, a, c, a])
    await engine.start(engine.state().queue[3]!.id)
    first.emit({ type: 'time', position: 4321, duration: 10_000 })
    engine.toggleShuffle()
    engine.toggleRepeat()
    engine.setVolume(.4)
    engine.mute()
    const restored = setup()
    restoreSession(restored.engine, saveSession(engine.state()), [a,b,c])
    expect(restored.log).toEqual([])
    const state = restored.engine.state()
    expect(state.queue[3]?.id).toBe(state.active)
    expect(state).toMatchObject({ phase: 'Paused', position: 4321, volume: .4, muted: true, shuffle: true, repeat: 'one' })
    await restored.engine.resume()
    expect(restored.log).toContain('load first:1@4321')
  })

  it('reports load errors and recovers with another provider, without recording a failed play', async () => {
    const { engine, first, second, played } = setup()
    first.failure = new Error('decode')
    await engine.play(a)
    expect(engine.state()).toMatchObject({ phase: 'Error', error: 'decode' })
    await engine.play(track('unavailable', '1'))
    expect(engine.state().phase).toBe('Error')
    expect(played).not.toHaveBeenCalled()
    await engine.play(b)
    second.emit({ type: 'error', message: 'connection lost' })
    second.emit({ type: 'playing' })
    expect(engine.state()).toMatchObject({ phase: 'Error', error: 'connection lost' })
  })

  it('fails closed when the previous provider cannot confirm shutdown', async () => {
    const { engine, first, second } = setup()
    await engine.play(a)
    const adapter = first.sessions[0]!.adapter
    const stop = adapter.dispose
    adapter.dispose = async () => { throw new Error('stop failed') }
    await engine.play(b)
    expect(second.sessions).toHaveLength(0)
    expect(engine.state()).toMatchObject({ phase: 'Error', error: 'stop failed' })
    adapter.dispose = stop
    await engine.resume()
    expect(second.sessions).toHaveLength(1)
    expect(engine.state().phase).toBe('Playing')
  })
})
