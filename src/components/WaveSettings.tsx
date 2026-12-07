import { motion } from '../renderer/MotionController'
import { useEffect, useRef, useState } from 'react'
import { SlidersHorizontal, X } from 'lucide-react'
import { t } from '../renderer/language'
import { useWavePreferences } from '../store/useWavePreferences'
import { defaultWaveSettings, waveCategories, waveFamiliarity, waveLanguages, waveMoods, waveSources,
  type WaveSettings as Settings } from '../types/wave'
import { IconButton } from './ui'
import { SettingRange } from './SettingsControls'

const moods = { any: 'Любое', calm: 'Спокойное', sad: 'Грустное', dark: 'Мрачное', energetic: 'Энергичное',
  happy: 'Весёлое', aggressive: 'Агрессивное', atmospheric: 'Атмосферное' }
const familiarity = { all: 'Всё', favorites: 'Любимое', similar: 'Похожее', new: 'Новое' }
const languages = { any: 'Любой', ru: 'Русский', en: 'Английский', other: 'Другие' }
const sources = { all: 'Все источники', soundcloud: 'SoundCloud', local: 'Локальная музыка' }
const balance = { familiar: 'Знакомые', similar: 'Похожие', experimental: 'Экспериментальные' }

function Choice<T extends string>({ title, options, labels, value, change }: {
  title: string; options: readonly T[]; labels: Record<T, string>; value: T; change: (value: T) => void
}) {
  return <label className="wave-setting"><span>{t(title)}</span>
    <select className="select" value={value} onChange={event => {
      const selected = options.find(item => item === event.currentTarget.value)
      if (selected) change(selected)
    }}>{options.map(item => <option key={item} value={item}>{t(labels[item])}</option>)}</select>
  </label>
}

export function WaveSettings({ embedded = false, active = true }: { embedded?: boolean; active?: boolean }) {
  const { open, data, load, save } = useWavePreferences()
  const dialog = useRef<HTMLDialogElement>(null)
  const dismiss = () => motion.closeDialog(dialog.current, close)
  const [draft, setDraft] = useState<Settings>(defaultWaveSettings)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const close = () => useWavePreferences.setState({ open: false })
  useEffect(() => {
    if (embedded ? !active : !open) return
    const node = dialog.current
    const previous = document.activeElement
    node?.showModal()
    setError('')
    setDraft(useWavePreferences.getState().data?.settings ?? defaultWaveSettings)
    let mounted = true
    void load().then(() => {
      if (mounted) setDraft(useWavePreferences.getState().data?.settings ?? defaultWaveSettings)
    }).catch(() => { if (mounted) setError(t('Не удалось загрузить настройки Wave.')) })
    return () => {
      mounted = false
      const restoreFocus = node?.open
      node?.close()
      if (restoreFocus && previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [open, load, embedded, active])
  if (!open && !embedded) return null

  const change = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setSaved(false)
    setDraft(previous => ({ ...previous, [key]: value }))
  }
  const changeBalance = (key: keyof Settings['balance'], value: number) => {
    const [first, second] = waveCategories.filter(category => category !== key)
    if (!first || !second) return
    const total = draft.balance[first] + draft.balance[second]
    const remaining = 100 - value
    const share = Math.round(remaining * (total ? draft.balance[first] / total : 0.5))
    change('balance', { ...draft.balance, [key]: value, [first]: share, [second]: remaining - share })
  }
  const apply = async (value: Settings) => {
    if (pending) return
    setPending(true)
    setError('')
    try { await save(value); if (embedded) { setDraft(value); setSaved(true) } else dismiss() }
    catch { setError(t('Не удалось сохранить настройки Wave.')) }
    finally { setPending(false) }
  }

  const form = <form onSubmit={event => { event.preventDefault(); void apply(draft) }}>
      {!embedded && <header><h2 id="wave-settings-title"><SlidersHorizontal size={18} />{t('Настройки Wave')}</h2>
        <IconButton icon={X} label={t('Закрыть')} disabled={pending} onClick={dismiss} /></header>}
      <fieldset className="wave-options" disabled={pending || !data}>
        <Choice title="Настроение" options={waveMoods} labels={moods} value={draft.mood} change={value => change('mood', value)} />
        <Choice title="Знакомство с музыкой" options={waveFamiliarity} labels={familiarity} value={draft.familiarity} change={value => change('familiarity', value)} />
        <Choice title="Язык музыки" options={waveLanguages} labels={languages} value={draft.language} change={value => change('language', value)} />
        <Choice title="Источники" options={waveSources} labels={sources} value={draft.source} change={value => change('source', value)} />
        <fieldset className="wave-genres">
          <legend>{t('Жанры')}</legend>
          <div>{data?.genreOptions.map(genre => <label key={genre}>
            <input type="checkbox" checked={draft.genres.includes(genre)} disabled={draft.genres.length >= 20 && !draft.genres.includes(genre)}
              onChange={event => change('genres', event.currentTarget.checked ? [...draft.genres, genre] : draft.genres.filter(item => item !== genre))} />
            <span>{genre}</span>
          </label>)}</div>
        </fieldset>
        <div className="wave-sliders">
          {embedded ? <SettingRange label={t('Разнообразие')} min={0} max={100} value={draft.diversity}
            initial={defaultWaveSettings.diversity} en={document.documentElement.lang === 'en'} change={value => change('diversity', value)} /> :
          <label className="wave-setting"><span>{t('Разнообразие')} <output>{draft.diversity}%</output></span>
            <input type="range" min="0" max="100" value={draft.diversity} onChange={event => change('diversity', Number(event.currentTarget.value))} />
          </label>}
          <label className={embedded ? 'wave-clock settings-row' : 'wave-clock'}>
            <strong className={embedded ? undefined : 'wave-setting'}>{t('Учитывать время суток')}</strong>
            <input type="checkbox" checked={draft.timeOfDay}
              onChange={event => change('timeOfDay', event.currentTarget.checked)} />
          </label>
        </div>
        <fieldset className="wave-balance">
          <legend>{t('Баланс подборки')}</legend>
          {waveCategories.map(key => embedded ? <SettingRange key={key} label={t(balance[key])} min={0} max={100}
            value={draft.balance[key]} initial={defaultWaveSettings.balance[key]}
            en={document.documentElement.lang === 'en'} change={value => changeBalance(key, value)} /> :
          <label className="wave-setting" key={key}><span>{t(balance[key])} <output>{draft.balance[key]}%</output></span>
            <input type="range" min="0" max="100" value={draft.balance[key]} onChange={event => changeBalance(key, Number(event.currentTarget.value))} />
          </label>)}
        </fieldset>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {saved && <p role="status">{t('Настройки Wave сохранены.')}</p>}
      <footer>
        <button type="button" className="button" disabled={pending || !data} onClick={() => { void apply(defaultWaveSettings) }}>
          {t('Сбросить настройки Wave')}
        </button>
        <button type="submit" className="button primary" disabled={pending || !data}>{t('Применить')}</button>
      </footer>
    </form>
  return embedded ? <div className="wave-settings wave-settings-inline">{form}</div> :
    <dialog ref={dialog} className="wave-settings" aria-labelledby="wave-settings-title"
      onCancel={event => { event.preventDefault(); if (!pending) dismiss() }}>{form}</dialog>
}
