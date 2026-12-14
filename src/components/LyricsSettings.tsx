import { useEffect, useRef, useState } from 'react'
import { usePreferences } from '../store/preferences'
import { lyricsDefaultOrder, lyricsDefaults, lyricsRanges, lyricsSources,
  type LyricsPreferences, type LyricsSourceId, type LyricsSourceStatus } from '../types/lyrics'
import { LyricsRecognitionSettings, rt } from './LyricsRecognitionSettings'

const switches = [
  ['autoSearch', 'Автоматический поиск', 'Automatic lookup'],
  ['autoScroll', 'Автоматическая прокрутка', 'Automatic scrolling'],
  ['multiSource', 'Искать по нескольким источникам', 'Search multiple sources'],
  ['preferSynced', 'Предпочитать синхронизированные тексты', 'Prefer synced lyrics'],
  ['preferWord', 'Предпочитать пословные и послоговые метки', 'Prefer word and syllable timing'],
  ['autoSelect', 'Автоматически выбирать лучший вариант', 'Select the best match automatically'],
  ['prefetch', 'Предзагружать текст следующего трека', 'Prefetch the next track’s lyrics'],
  ['useRecognition', 'Разрешить локальное распознавание', 'Allow local recognition'],
] as const
const descriptions: Record<LyricsSourceId, [string, string]> = {
  embedded: ['Тексты в тегах локальных аудиофайлов.', 'Lyrics in the metadata of local audio files.'],
  sidecar: ['Файл с тем же именем в папке трека.', 'A file with the same base name in the track folder.'],
  lrclib: ['Общедоступный каталог текстов с поиском по версии записи.', 'Public catalog with recording version matching.'],
  openhymnal: ['Исторические гимны с указанием авторства и статуса текста. Поддерживает предзагрузку.',
    'Historical hymns with writer and rights metadata. Supports prefetching.'],
  wikisource: ['Русские стихи в общественном достоянии. Нужны совпадение заглавия или первой строки и полное имя автора.',
    'Public-domain Russian verse. Matches the title or opening line and the writer’s full name.'],
}
const statusNames: Record<LyricsSourceStatus['availability'], [string, string]> = {
  unknown: ['Ещё не проверялся', 'Unchecked'], available: ['Доступен', 'Available'],
  unavailable: ['Недоступен', 'Unavailable'], limited: ['Лимит запросов', 'Rate limited'],
}
const typography = [
  ['fontSize', 'Размер шрифта, px', 'Font size, px', 1], ['weight', 'Жирность шрифта', 'Font weight', 50],
  ['lineHeight', 'Межстрочное расстояние', 'Line spacing', 0.05], ['dim', 'Приглушение неактивных строк, %', 'Dim inactive lines, %', 1],
] as const

export function LyricsSettings() {
  const lyrics = usePreferences(state => state.lyrics)
  const save = usePreferences(state => state.save)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [statuses, setStatuses] = useState<LyricsSourceStatus[]>([])
  const dragged = useRef<LyricsSourceId | undefined>(undefined)

  useEffect(() => {
    let active = true
    const read = () => { void window.lumen.lyricsStatuses().then(value => { if (active) setStatuses(value) }, () => {}) }
    read()
    const refresh = setInterval(read, 5000)
    return () => { active = false; clearInterval(refresh) }
  }, [])

  function update(patch: Partial<LyricsPreferences>) {
    setMessage('')
    void save({ lyrics: patch }).catch(() => setMessage(rt('Не удалось сохранить параметры.', 'Could not save preferences.')))
  }

  async function clear() {
    setBusy(true)
    try { await window.lumen.clearLyricsCache(); setMessage(rt('Кэш поиска очищен.', 'Lyrics lookup cache cleared.')) }
    catch { setMessage(rt('Не удалось очистить кэш.', 'Could not clear the cache.')) }
    finally { setBusy(false) }
  }

  function move(source: LyricsSourceId, to: number) {
    if (to < 0 || to >= lyrics.sourceOrder.length) return
    const sourceOrder = lyrics.sourceOrder.filter(id => id !== source)
    sourceOrder.splice(to, 0, source)
    update({ sourceOrder })
  }

  return <>
    {switches.map(([key, ru, en]) => <label key={key} className="settings-row"><span>{rt(ru, en)}</span>
      <input type="checkbox" checked={lyrics[key]} onChange={event => update({ [key]: event.currentTarget.checked })} /></label>)}
    <label className="settings-row"><span>{rt('Подсветка', 'Highlighting')}</span>
      <select className="select" value={lyrics.wordSync ? 'word' : 'line'} onChange={event => update({ wordSync: event.currentTarget.value === 'word' })}>
        <option value="word">{rt('Пословная, если есть метки', 'Word by word when timed')}</option>
        <option value="line">{rt('Построчная', 'Line by line')}</option>
      </select></label>
    <div className="settings-row lyrics-style-setting">
      <span id="lyrics-panel-style">{rt('Стиль панели текста', 'Lyrics panel style')}</span>
      <div className="lyrics-style-options" role="group" aria-labelledby="lyrics-panel-style">
        {(['glass', 'clean'] as const).map(panelStyle => <button type="button" className="button" key={panelStyle}
          data-panel-style={panelStyle} aria-pressed={lyrics.panelStyle === panelStyle}
          onClick={() => { if (lyrics.panelStyle !== panelStyle) update({ panelStyle }) }}>
          <span className="lyrics-style-preview" aria-hidden="true"><span><i /><i /><i /></span></span>
          {panelStyle === 'glass' ? 'Glass' : 'Clean'}
        </button>)}
      </div>
    </div>
    {typography.map(([key, ru, en, step]) => <label key={key} className="settings-row"><span>{rt(ru, en)}</span>
      <input key={lyrics[key]} className="select" type="number" min={lyricsRanges[key][0]} max={lyricsRanges[key][1]} step={step}
        defaultValue={lyrics[key]} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} onBlur={event => {
          const value = event.currentTarget.valueAsNumber
          if (!Number.isFinite(value)) { event.currentTarget.value = String(lyrics[key]); return }
          const next = Math.max(lyricsRanges[key][0], Math.min(lyricsRanges[key][1], value))
          event.currentTarget.value = String(next)
          if (next !== lyrics[key]) update({ [key]: next })
        }} /></label>)}
    <h3 className="lyrics-settings-models">{rt('Источники текстов', 'Lyrics sources')}</h3>
    <ol className="lyrics-provider-list">{lyrics.sourceOrder.map((id, index) => {
      const source = lyricsSources.find(item => item.id === id)!
      const enabled = !lyrics.disabledSources.includes(id)
      const availability = statuses.find(item => item.id === id)?.availability ?? 'unknown'
      return <li key={id} className="settings-row lyrics-provider-row" onDragOver={event => {
        if (dragged.current) event.preventDefault()
      }} onDrop={event => {
        event.preventDefault()
        if (dragged.current) move(dragged.current, index)
        dragged.current = undefined
      }}>
        <button type="button" className="button lyrics-sort-handle" draggable
          aria-label={`${rt('Переместить источник', 'Move source')} ${source.name}`}
          title={rt('Перетащите или используйте стрелки ↑ / ↓', 'Drag or use ↑ / ↓')}
          onKeyDown={event => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
            event.preventDefault()
            move(id, index + (event.key === 'ArrowUp' ? -1 : 1))
          }}
          onDragStart={event => { dragged.current = id; event.dataTransfer.setData('text/plain', id); event.dataTransfer.effectAllowed = 'move' }}
          onDragEnd={() => { dragged.current = undefined }}>⠿ {index + 1}</button>
        <label><strong>{source.name}</strong><small>{rt(...descriptions[id])}</small>
          <small>{source.formats} · {enabled ? rt(...statusNames[availability]) : rt('Выключен', 'Disabled')}</small>
          <input type="checkbox" checked={enabled} aria-label={source.name}
            onChange={event => update({ disabledSources: event.currentTarget.checked ? lyrics.disabledSources.filter(value => value !== id) :
              [...lyrics.disabledSources, id] })} /></label>
      </li>
    })}</ol>
    <div className="lyrics-actions">
      <button className="button" type="button" onClick={() => update({ sourceOrder: lyricsDefaultOrder })}>
        {rt('Восстановить порядок источников', 'Restore source order')}</button>
      <button className="button" type="button" disabled={busy} onClick={() => { void clear() }}>{rt('Очистить кэш поиска', 'Clear lookup cache')}</button>
      <button className="button" type="button" onClick={() => update(lyricsDefaults)}>{rt('Сбросить параметры текста', 'Reset lyrics preferences')}</button>
    </div>
    {message && <p role="status">{message}</p>}
    <h3 className="lyrics-settings-models">{rt('Локальное распознавание', 'Local recognition')}</h3>
    {lyrics.useRecognition && <LyricsRecognitionSettings />}
  </>
}
