import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Disc3, RotateCcw, Search, X } from 'lucide-react'
import { motion } from '../renderer/MotionController'
import { useMetadata } from '../store/metadata'
import { usePreferences } from '../store/preferences'
import { metadataSources, type MetadataDetails, type MetadataEdit, type MetadataProgress,
  type MetadataSource, type RecordingInfo } from '../types/metadata'
import { trackKey, type TrackKey } from '../types/track'
import { rt } from './LyricsRecognitionSettings'
import { duration, IconButton } from './ui'
import '../renderer/metadata.css'

const switches = [
  ['automatic', 'Определять исполнителей при воспроизведении SoundCloud', 'Identify SoundCloud artists during playback'],
  ['artists', 'Показывать уточнённых исполнителей', 'Display resolved artists'],
  ['titles', 'Уточнять названия композиций', 'Display resolved titles'],
  ['lyrics', 'Искать по уточнённым данным в Lyrics', 'Use resolved credits in Lyrics'],
  ['wave', 'Учитывать в Wave и рекомендациях', 'Use in Wave and recommendations'],
  ['statistics', 'Пересчитывать статистику по уточнённым данным', 'Group listening statistics by resolved credits'],
] as const
const sourceIds = Object.keys(metadataSources) as MetadataSource[]
const sourceNames = (info: RecordingInfo) => sourceIds.filter(id => info.ids[id]).map(id => metadataSources[id]).join(' · ')
const failure = () => rt('Не удалось выполнить операцию. Повторите попытку.', 'Could not complete the operation. Please retry.')

export function MetadataSettings() {
  const options = usePreferences(state => state.metadata)
  const save = usePreferences(state => state.save)
  const [progress, setProgress] = useState<MetadataProgress>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const poll = () => void window.lumen.metadataBatch('status').then(value => {
      if (!active) return
      setProgress(value)
      if (value.running) timer = setTimeout(poll, 1200)
    }, () => setMessage(failure()))
    poll()
    return () => { active = false; clearTimeout(timer) }
  }, [progress?.running])
  const toggle = (id: keyof typeof options, label: string) => <label className="settings-row" key={id}>
    <span>{label}</span><input type="checkbox" checked={options[id]} onChange={event => {
      setMessage('')
      void save({ metadata: { [id]: event.target.checked } }).catch(() => setMessage(failure()))
    }} /></label>
  async function action(kind: 'start' | 'stop' | 'clear') {
    setBusy(true)
    setMessage('')
    try {
      if (kind === 'clear') {
        await window.lumen.metadataClear()
        setProgress(await window.lumen.metadataBatch('status'))
        setMessage(rt('Кэш очищен. Ручные исправления сохранены.', 'Cache cleared. Manual changes kept.'))
      } else setProgress(await window.lumen.metadataBatch(kind))
    } catch { setMessage(failure()) }
    finally { setBusy(false) }
  }
  return <>
    {switches.map(([id, ru, en]) => toggle(id, rt(ru, en)))}
    <h3 className="lyrics-settings-models">{rt('Источники метаданных', 'Metadata sources')}</h3>
    {sourceIds.map(id => toggle(id, metadataSources[id]))}
    <p className="metadata-note">{rt('Внешним базам передаются поисковые поля записи. Описание и теги анализируются в Lumen. Проверка медиатеки включает локальные треки. Аудио остаётся на устройстве.',
      'Search fields are sent to enabled catalogs. Descriptions and tags are analyzed in Lumen. Library checks include local tracks. Audio stays on this device.')}</p>
    <div className="metadata-actions">
      <button className="button" disabled={busy || (!progress?.running && !sourceIds.some(id => options[id]))}
        onClick={() => void action(progress?.running ? 'stop' : 'start')}>
        {progress?.running ? rt('Остановить', 'Stop') : rt('Перепроверить медиатеку', 'Recheck library')}</button>
      <button className="button" disabled={busy} onClick={() => void action('clear')}>{rt('Очистить кэш метаданных', 'Clear metadata cache')}</button>
      {!!progress?.total && <span>{progress.done} / {progress.total}</span>}
    </div>
    {message && <p role="status">{message}</p>}
  </>
}

export function MetadataDialog() {
  const target = useMetadata(state => state.dialog)
  return target ? createPortal(<SongInfo key={trackKey(target)} target={target} />, document.body) : null
}

function SongInfo({ target }: { target: TrackKey }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [details, setDetails] = useState<MetadataDetails>()
  const [draft, setDraft] = useState({ artist: '', title: '', original: '' })
  const [originalArtist, setOriginalArtist] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const options = usePreferences(state => state.metadata)
  const dirty = useRef(false)
  const accept = (data: MetadataDetails) => {
    setDetails(data)
    if (!dirty.current) setOriginalArtist(data.current?.originalArtist ?? '')
    if (!dirty.current) setDraft({ artist: data.current?.artist ?? data.raw.artist ?? '',
      title: data.current?.title ?? data.raw.title, original: data.current?.original ?? data.raw.title })
  }
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const read = () => void window.lumen.metadataDetails(target).then(data => {
      if (!active) return
      accept(data)
      if (data.pending) timer = setTimeout(read, 1000)
    }, () => setMessage(failure()))
    read()
    return () => { active = false; clearTimeout(timer); node.close() }
  }, [target])
  const close = () => motion.closeDialog(dialog.current, () => useMetadata.setState({ dialog: null }))
  async function change(edit?: MetadataEdit) {
    setBusy(true)
    setMessage('')
    try {
      const result = edit ? await window.lumen.metadataEdit(target, edit) : await window.lumen.metadataCheck(target)
      if (edit) dirty.current = false
      accept(result)
      if (edit) setMessage(rt('Изменения сохранены', 'Changes saved'))
    } catch { setMessage(failure()) }
    finally { setBusy(false) }
  }
  const raw = details?.raw, info = details?.current
  const confidence = { high: rt('Высокая', 'High'), medium: rt('Средняя', 'Medium'), low: rt('Низкая', 'Low') }
  const soundcloud = target.providerId === 'soundcloud'
  const field = (label: string, value: unknown) => typeof value === 'string' && value &&
    <><dt>{label}</dt><dd>{value}</dd></>
  return <dialog ref={dialog} className="metadata-dialog" aria-labelledby="metadata-heading"
    onCancel={event => { event.preventDefault(); close() }}>
    <header><Disc3 size={21} /><h2 id="metadata-heading">{rt('Информация о композиции', 'Song information')}</h2>
      <IconButton icon={X} label={rt('Закрыть', 'Close')} onClick={close} /></header>
    {details && raw && <>
      <section><h3>{soundcloud ? 'SoundCloud' : rt('Исходные данные', 'Source metadata')} · {duration(raw.durationMs)}</h3>
        <dl>{field(rt('Название', 'Title'), raw.title)}
          {soundcloud && field(rt('Загрузил', 'Uploader'), raw.metadata.uploader ?? raw.artist)}
          {field(rt('Исполнитель', 'Artist'), soundcloud ? raw.metadata.artistCredit : raw.artist)}
          {field(rt('Альбом', 'Album'), raw.album ?? raw.metadata.albumTitle)}
          {field(rt('Жанр', 'Genre'), raw.metadata.genre)}{field('ISRC', raw.metadata.isrc)}
          {field(rt('Ссылка', 'Link'), raw.metadata.permalink)}
        </dl>
      </section>
      <section><h3>{details.manual === 'raw' ? rt('Выбраны исходные данные', 'Source data selected') : details.manual ?
        rt('Исправлено вручную', 'Manual correction') : info ? rt('Высокая достоверность', 'High confidence') :
          rt('Исходные данные сохранены', 'Using source data')}</h3>
        {info && <dl>
          {field(rt('Источники', 'Sources'), sourceNames(info))}
          {field(rt('Участники', 'Featuring'), info.guests?.join(', '))}
          {field(rt('Альбом', 'Album'), info.album)}{field(rt('Год', 'Year'), info.year)}
          {field(rt('Жанр', 'Genre'), info.genre)}{field(rt('Автор', 'Writer'), info.writer)}
          {field(rt('Продюсер', 'Producer'), info.producer)}{field(rt('Ремикс', 'Remixer'), info.remixer)}
          {field('ISRC', info.isrc)}{field(rt('Запись', 'Recording'), info.link)}
          {field(rt('Оригинал', 'Original'), info.originalLink)}
          {sourceIds.map(id => info.ids[id] && <div key={id}>{field(metadataSources[id], info.ids[id])}</div>)}
        </dl>}
        <form onSubmit={event => { event.preventDefault(); void change(originalArtist.trim() ? { ...draft, originalArtist } : draft) }}>
          {([['artist', 'Исполнитель', 'Artist'], ['title', 'Название версии', 'Display title'],
            ['original', 'Оригинальное название', 'Original title']] as const).map(([id, ru, en]) =>
            <label key={id}>{rt(ru, en)}<input className="select" value={draft[id]} maxLength={1000} required
              onChange={event => { dirty.current = true; setDraft({ ...draft, [id]: event.target.value }) }} /></label>)}
          <label>{rt('Исполнитель оригинала', 'Original artist')}<input className="select" value={originalArtist}
            placeholder={draft.artist} maxLength={512} onChange={event => {
              dirty.current = true
              setOriginalArtist(event.target.value)
            }} /></label>
          <div className="metadata-actions">
            <button type="submit" className="button" disabled={busy || Object.values(draft).some(value => !value.trim())}>
              {rt('Сохранить', 'Save')}</button>
            <button type="button" className="button" disabled={busy} onClick={() => void change('restore')}>
              <RotateCcw size={14} />{rt('Восстановить исходные', 'Restore source')}</button>
            {details.manual && <button type="button" className="button" disabled={busy} onClick={() => void change('auto')}>
              {rt('Вернуть автовыбор', 'Use automatic choice')}</button>}
          </div>
        </form>
      </section>
      <section>
        <div className="metadata-actions">
          <button className="button" type="button" disabled={busy || details.pending || !sourceIds.some(id => options[id])}
            onClick={() => void change()}><Search size={15} />{busy || details.pending ? rt('Проверка…', 'Checking…') :
              rt('Поиск метаданных', 'Search metadata')}</button>
          <small>{details.checked ? new Date(details.checked).toLocaleString() : rt('Ещё не проверяли', 'Not checked yet')}</small>
        </div>
        {!!details.failed.length && <p className="metadata-note">{rt('Недоступны · ', 'Unavailable · ')}
          {details.failed.map(id => metadataSources[id]).join(', ')}</p>}
        {details.checked && !details.candidates.length && <p className="metadata-note">{rt('Совпадений нет', 'No matches')}</p>}
        {details.candidates.map(item => <article key={JSON.stringify(item.ids)}>
          <div><strong>{item.artist} — {item.title}</strong>
            <small>{sourceNames(item)} · {confidence[item.confidence]} · {duration(item.durationMs ?? null)}</small>
            <small>{[item.album, item.year, item.isrc].filter(Boolean).join(' · ')}</small>
            <small>{item.evidence.join(' · ')}</small>
          </div>
          <button type="button" className="button" disabled={busy} onClick={() => void change({ choice: JSON.stringify(item.ids) })}>
            {rt('Выбрать', 'Select')}</button>
        </article>)}
      </section>
    </>}
    {message && <p role="status">{message}</p>}
  </dialog>
}
