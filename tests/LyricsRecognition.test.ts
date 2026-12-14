import { expect, it, vi } from 'vitest'
import { openDatabase } from '../src/database/database'
import { TrackLibrary } from '../src/library/TrackLibrary'
import { LyricsService } from '../src/lyrics/LyricsService'
import { parseRecognitionEdits, parseRecognitionOutput, preferredTranscription } from '../src/lyrics/recognitionOutput'
import type { Track } from '../src/types/track'

it('keeps Whisper timestamps and language while rejecting non-speech cues and low-confidence words', () => {
  const parsed = parseRecognitionOutput({ result: { language: 'ru' }, transcription: [
    { offsets: { from: 80, to: 1100 }, text: '[музыка]', tokens: [{ id: 33, text: 'музыка', p: 0.9 }] },
    { offsets: { from: 1800, to: 3600 }, text: ' Строка ', tokens: [{ id: 100, text: 'Строка', p: 0.87 }] },
    { offsets: { from: 4600, to: 4800 }, text: 'Сомнительно', tokens: [{ id: 100, text: 'Сомнительно', p: 0.12 }] },
  ] }, 5000)
  expect(parsed).toMatchObject({ language: 'ru', coverage: 1800, lines: [{ timeMs: 1800, text: 'Строка' }, { timeMs: 3600, text: '' }] })
  expect(preferredTranscription(parsed, { ...parsed, confidence: 0.99, coverage: 400 })).toBe(parsed)
  expect(preferredTranscription(parsed, { ...parsed, confidence: 0.99 }).confidence).toBe(0.99)
  expect(parseRecognitionOutput({ transcription: [] }, 5000).lines).toEqual([])
  const crossesPause = { result: { language: 'en' }, transcription: [
    { offsets: { from: 100, to: 4300 }, text: 'Voice', tokens: [{ id: 100, text: 'Voice', p: 0.9 }] },
  ] }
  expect(parseRecognitionOutput(crossesPause, 5000, [{ startMs: 200, endMs: 1200 }]).lines)
    .toEqual([{ timeMs: 200, text: 'Voice' }, { timeMs: 1200, text: '' }])
})

it('preserves pause cues in edits and rejects duplicate or malformed timestamps', () => {
  const lines = [{ timeMs: 200, text: '  edited  ' }, { timeMs: 500, text: '' }]
  expect(parseRecognitionEdits(lines)).toEqual([{ timeMs: 200, text: 'edited' }, { timeMs: 500, text: '' }])
  expect(() => parseRecognitionEdits([lines[0], lines[0]])).toThrow()
  expect(() => parseRecognitionEdits([{ timeMs: NaN, text: 'invalid' }])).toThrow()
  expect(() => parseRecognitionEdits([{ timeMs: 0, text: '' }])).toThrow()
})

it('binds AI results to the authorized file identity and gives an imported text precedence', async () => {
  using db = openDatabase(':memory:')
  const track: Track = { providerId: 'local', trackId: 'local1', title: 'Fixture', artist: 'Source',
    album: null, artwork: null, durationMs: 2000, metadata: {} }
  new TrackLibrary(db).save(track, 'test.wav')
  db.prepare("UPDATE local_sources SET file_identity='first' WHERE track_id=?").run(track.trackId)
  const find = vi.fn(async () => ({ status: 'not-found' as const }))
  const service = new LyricsService(db, { id: 'test', name: 'Test', find })
  service.setOffset(track, 200)
  service.saveRecognition(track, 'first', [{ timeMs: 100, text: 'Recognized' }], 'en')
  expect(await service.lookup(track, null)).toMatchObject({ recognition: { language: 'en' }, offsetMs: 200 })
  expect(find).not.toHaveBeenCalled()
  db.prepare("UPDATE local_sources SET file_identity='replacement' WHERE track_id=?").run(track.trackId)
  expect((await service.lookup(track, null)).match.status).toBe('not-found')
  expect(find).toHaveBeenCalledTimes(1)
  service.saveRecognition(track, 'replacement', [{ timeMs: 100, text: 'Recognized again' }], 'en')
  service.saveImport(track, 'txt', 'User text')
  expect(await service.lookup(track, null)).toEqual({ match: { status: 'plain', text: 'User text' }, source: null, offsetMs: 200 })
})
