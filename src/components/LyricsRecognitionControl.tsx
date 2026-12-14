import { useEffect, useState } from 'react'
import type { LyricsLine, LyricsResult } from '../types/lyrics'
import type { RecognitionError } from '../types/lyricsRecognition'
import type { TrackKey } from '../types/track'
import { useLyricsRecognition } from '../store/useLyricsRecognition'
import { recognitionModeName, rt } from './LyricsRecognitionSettings'

const errors: Record<RecognitionError, [string, string]> = {
  disabled: ['Включите распознавание в настройках текстов песен.', 'Enable recognition in Lyrics settings.'],
  busy: ['Другая запись уже обрабатывается.', 'Another track is being processed.'],
  source: ['Нужен доступный локальный трек длительностью до 15 минут.', 'Use an available local track of up to 15 minutes.'],
  models: ['Проверьте модели, компоненты и доступную память в настройках Lumen Lyrics.', 'Check the models, components and available memory in Lumen Lyrics settings.'],
  gpu: ['GPU не удалось запустить. Выберите CPU или проверьте драйвер NVIDIA.', 'GPU failed to start. Select CPU or check the NVIDIA driver.'],
  decode: ['Не удалось прочитать аудиофайл для распознавания.', 'Could not decode the audio file for recognition.'],
  engine: ['Не удалось выполнить распознавание.', 'Recognition could not run.'],
  changed: ['Файл или текст изменился во время обработки.', 'The audio or lyrics changed during processing.'],
}

export function LyricsEditor({ initial, save, close, stamp }: { initial: LyricsLine[]; save: (rows: LyricsLine[]) => Promise<void>;
  close: () => void; stamp?: (row: LyricsLine) => number | null }) {
  const [rows, setRows] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const update = (index: number, patch: Partial<LyricsLine>) =>
    setRows(values => values.map((value, i) => i === index ? { ...value, ...patch } : value))
  async function submit() {
    setBusy(true)
    setError(false)
    try { await save([...rows].sort((a, b) => a.timeMs - b.timeMs)); close() }
    catch { setError(true) }
    finally { setBusy(false) }
  }
  return <>
    <div className="lyrics-editor">
      {rows.map((row, i) => <div className="lyrics-edit-row" key={i}>
        <input type="number" min="0" step="1" aria-label={`${rt('Время строки в мс', 'Line time in ms')} ${i + 1}`}
          value={Number.isFinite(row.timeMs) ? row.timeMs : ''} onChange={event => update(i, { timeMs: event.target.valueAsNumber })} />
        <textarea rows={2} maxLength={500} aria-label={`${rt('Строка', 'Line')} ${i + 1}`} placeholder={rt('Пауза', 'Pause')}
          value={row.text} onChange={event => update(i, { text: event.target.value })} />
        <div>{stamp && <button type="button" className="button" title={rt('Поставить метку по позиции плеера', 'Stamp from playhead')}
          onClick={() => { const timeMs = stamp(row); if (timeMs !== null) update(i, { timeMs }) }}>{rt('Метка', 'Stamp')}</button>}
        <button type="button" className="button" aria-label={`${rt('Удалить строку', 'Remove line')} ${i + 1}`}
          onClick={() => setRows(values => values.filter((_value, index) => i !== index))}>×</button></div>
      </div>)}
    </div>
    <div className="lyrics-actions">
      <button type="button" className="button" disabled={busy || rows.length >= 2000}
        onClick={() => setRows(values => [...values, { timeMs: stamp ? NaN : (values.at(-1)?.timeMs || 0) + 1, text: '' }])}>{rt('Добавить строку', 'Add line')}</button>
      <button type="button" className="button" disabled={busy} onClick={() => { void submit() }}>{rt('Сохранить', 'Save')}</button>
      <button type="button" className="button" disabled={busy} onClick={close}>{rt('Отменить', 'Cancel')}</button>
    </div>
    {error && <p role="status" className="lyrics-status">{rt('Проверьте время, уникальность меток и содержимое строк.',
      'Check the times, unique timestamps and text.')}</p>}
  </>
}

export function LyricsRecognitionControl({ track, result, refresh, setResult, editing, setEditing }: {
  track: TrackKey; result: LyricsResult | undefined; refresh: (id: number) => void; setResult: (value: LyricsResult) => void
  editing: boolean; setEditing: (value: boolean) => void
}) {
  const state = useLyricsRecognition()
  const [error, setError] = useState<RecognitionError | null>(null)
  const match = result?.match
  const job = state?.job?.track.trackId === track.trackId ? state.job : null
  const complete = job?.phase === 'complete' ? job.id : 0
  useEffect(() => { if (complete) refresh(complete) }, [refresh, complete])
  if (!state) return null
  const active = job?.phase === 'preparing' || job?.phase === 'recognizing' || job?.phase === 'cancelling'
  const recognized = !!result?.recognition
  const missing = (match?.status === 'not-found' || match?.status === 'network-error') &&
    !result?.variants?.some(variant => !variant.original && variant.timing !== 'instrumental')
  const canStart = state.available && state.settings.enabled && (recognized || missing)

  async function start() {
    if (!window.confirm(rt('Подтвердите, что у вас есть права на обработку этого локального файла. При повторном запуске новый успешный результат заменит предыдущий.',
      'Confirm that you have permission to process this local file. On a rerun, a successful result replaces the previous one.'))) return
    setEditing(false)
    setError(null)
    try { setError(await window.lumen.lyricsRecognition.start(track, true)) }
    catch { setError('source') }
  }

  if (editing && recognized && match?.status === 'synced') return <LyricsEditor initial={match.lines} close={() => setEditing(false)}
    save={async rows => { setResult(await window.lumen.lyricsRecognition.save(track, rows)) }} />
  const failure = error ?? job?.error
  return <>
    {(recognized || canStart || active) && <div className="lyrics-actions">
      {canStart && !active && <button type="button" className="button" onClick={() => { void start() }}>
        {recognized ? rt('Распознать заново', 'Recognize again') : rt('Распознать текст с помощью ИИ', 'Recognize lyrics with AI')}
      </button>}
      {recognized && !active && <button type="button" className="button" onClick={() => setEditing(true)}>{rt('Редактировать текст и время', 'Edit lyrics and timing')}</button>}
      {active && <><progress max={100} value={job.progress ?? undefined} aria-label={rt('Распознавание текста', 'Lyrics recognition')} />
        <button type="button" className="button" disabled={job.phase === 'cancelling'}
          onClick={() => { void window.lumen.lyricsRecognition.cancel() }}>{rt('Отменить распознавание', 'Cancel recognition')}</button></>}
    </div>}
    {active && <p className="lyrics-status" role="status">{recognitionModeName[job.mode]()} · {job.phase === 'preparing' ?
      rt('Подготовка аудио', 'Preparing audio') : job.phase === 'cancelling' ? rt('Отмена…', 'Cancelling…') : rt('Распознавание…', 'Recognizing…')}</p>}
    {failure && <p className="lyrics-status" role="status">{rt(...errors[failure])}</p>}
    {job?.phase === 'empty' && <p className="lyrics-status" role="status">{rt('Разборчивый вокал не обнаружен.', 'No intelligible vocals detected.')}</p>}
    {job?.phase === 'cancelled' && <p className="lyrics-status" role="status">{rt('Распознавание отменено.', 'Recognition cancelled.')}</p>}
  </>
}
