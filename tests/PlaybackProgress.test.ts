import { describe, expect, it } from 'vitest'
import { PlaybackProgress, type ProgressSample } from '../src/renderer/PlaybackProgress'

const playing: ProgressSample = { active: 1, position: 1000, duration: 10_000, playing: true, rate: 1, revision: 1 }

describe('visual playback progress', () => {
  it('moves between real samples and gradually reconciles timing drift', () => {
    const progress = new PlaybackProgress()
    progress.update(playing, 0)
    expect(progress.position(16)).toBe(1016)
    progress.update({ ...playing, position: 1150 }, 200)
    expect(progress.position(200)).toBe(1200)
    expect(progress.position(216)).toBeGreaterThan(1200)
    expect(progress.position(380)).toBe(1330)
    progress.update({ ...playing, position: 1390 }, 400)
    expect(progress.position(400)).toBe(1350)
    expect(progress.position(580)).toBe(1570)
  })

  it('keeps the previous position on a rate change and then follows the actual rate', () => {
    const progress = new PlaybackProgress()
    progress.update(playing, 0)
    progress.update({ ...playing, position: 1100, rate: 1.5 }, 100)
    expect(progress.position(100)).toBe(1100)
    expect(progress.position(140)).toBe(1160)
  })

  it('stops, seeks in either direction and resets immediately on a track switch', () => {
    const progress = new PlaybackProgress()
    progress.update(playing, 0)
    expect(progress.position(130)).toBe(1130)
    progress.update({ ...playing, position: 1130, playing: false }, 130)
    expect(progress.moving(350)).toBe(false)
    expect(progress.position(350)).toBe(1130)
    progress.update({ ...playing, position: 1130 }, 400)
    progress.update({ ...playing, position: 1200, revision: 2 }, 415)
    expect(progress.position(415)).toBe(1200)
    progress.update({ ...playing, position: 1150, revision: 3 }, 425)
    expect(progress.position(425)).toBe(1150)
    progress.update({ ...playing, active: 2, position: 0 }, 450)
    expect(progress.position(450)).toBe(0)
  })

  it('limits prediction when samples stop and clamps to the track duration', () => {
    const progress = new PlaybackProgress()
    progress.update(playing, 0)
    expect(progress.position(5000)).toBe(1950)
    expect(progress.moving(5000)).toBe(false)
    progress.update({ ...playing, position: 9980 }, 5000)
    expect(progress.position(5030)).toBe(10_000)
    expect(progress.moving(5030)).toBe(false)
  })
})
