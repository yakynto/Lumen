import { Activity, Check, Gauge, RotateCcw, SlidersHorizontal, Sparkles } from 'lucide-react'
import { useId, useRef, useState, useSyncExternalStore } from 'react'
import { motion } from '../renderer/MotionController'
import { usePreferences } from '../store/preferences'
import {
  defaultMotion, defaultWheelScroll, motionFrameRates, motionGroups,
  type MotionFrameRate, type MotionGroup, type MotionSettings as Configuration,
} from '../types/motion'
import { SettingRange, SettingsSubsection } from './SettingsControls'
const modes = [
  ['performance', Gauge, 'Производительность', 'Performance', 'Минимальная нагрузка', 'Minimal load'],
  ['standard', Activity, 'Стандартный', 'Standard', 'Баланс эффектов', 'Balanced effects'],
  ['ultra', Sparkles, 'Ультра', 'Ultra', 'Максимум эффектов', 'Maximum effects'],
  ['custom', SlidersHorizontal, 'Пользовательский', 'Custom', 'Свои настройки', 'Your own settings'],
] as const

const names: Record<MotionGroup, [string, string]> = {
  pages: ['Переходы между страницами', 'Page transitions'],
  cards: ['Музыкальные карточки', 'Music cards'],
  controls: ['Реакция кнопок', 'Button feedback'],
  favorites: ['Добавление в любимые', 'Adding favorites'],
  track: ['Смена обложки, названия и исполнителя', 'Artwork, title and artist changes'],
  glow: ['Переходы свечения обложки', 'Artwork glow transitions'],
  panels: ['Боковые панели', 'Side panels'],
  overlays: ['Контекстные меню и диалоги', 'Context menus and dialogs'],
  settings: ['Категории настроек', 'Settings categories'],
  fullscreen: ['Полноэкранный плеер', 'Fullscreen player'],
  themes: ['Смена темы', 'Theme transitions'],
  statistics: ['Графики и показатели статистики', 'Statistics charts and metrics'],
  search: ['Результаты поиска', 'Search results'],
  wave: ['Визуализация Lumen Wave', 'Lumen Wave visualization'],
  loading: ['Индикаторы загрузки и скелетоны', 'Loading indicators and skeletons'],
}

export function MotionSettings() {
  const saved = usePreferences(state => state.motion)
  const save = usePreferences(state => state.save)
  const en = usePreferences(state => state.language === 'en')
  const systemReducesMotion = useSyncExternalStore(motion.subscribeSystemMotion, motion.systemReducesMotion)
  const [draft, setDraft] = useState<Configuration>()
  const latest = useRef<Promise<void> | undefined>(undefined)
  const radioGroup = useId()
  const [previousMode, setPreviousMode] = useState(saved.mode === 'off' ? 'standard' : saved.mode)
  const [error, setError] = useState(false)
  const value = draft ?? saved
  const tr = (ru: string, english: string) => en ? english : ru
  const commit = (next: Configuration) => {
    setError(false)
    setDraft(next)
    motion.preview(next)
    const write = save({ motion: next })
    latest.current = write
    void write.catch(() => { if (latest.current === write) setError(true) }).finally(() => {
      if (latest.current !== write) return
      latest.current = undefined
      motion.preview()
      setDraft(undefined)
    })
  }
  const custom = (patch: Partial<Configuration>) => commit({ ...value, ...patch, mode: 'custom' })
  return <div className="motion-settings">
    <label className="settings-row"><span><strong>{tr('Анимации интерфейса', 'Interface animations')}</strong></span>
      <input id="motion-enabled" type="checkbox" role="switch" checked={value.mode !== 'off'} onChange={event => {
        const enabled = event.currentTarget.checked
        if (value.mode !== 'off') setPreviousMode(value.mode)
        commit({ ...value, mode: enabled ? previousMode : 'off' })
      }} />
    </label>
    <fieldset className="motion-mode-picker">
      <legend>{tr('Режим Lumen Motion', 'Lumen Motion mode')}</legend>
      <div className="motion-modes">
        {modes.map(([mode, Icon, ru, english, description, englishDescription]) =>
          <label className="motion-mode" key={mode}>
            <input type="radio" name={radioGroup} value={mode} checked={value.mode === mode}
              onChange={() => commit({ ...value, mode })} />
            <span className="motion-mode-card">
              <span className="motion-mode-icons" aria-hidden="true"><Icon size={20} /><span className="motion-mode-selected"><Check size={12} /></span></span>
              <strong>{tr(ru, english)}</strong><small>{tr(description, englishDescription)}</small>
            </span>
          </label>)}
      </div>
    </fieldset>
    <label className="settings-row"><span>
      <strong>{tr('Учитывать уменьшение движения Windows', 'Follow Windows reduced motion')}</strong>
      <small>{systemReducesMotion && value.mode !== 'off'
        ? value.followSystem
          ? tr('Windows запрашивает меньше движения. В Lumen действуют короткие затухания.', 'Windows requests reduced motion. Lumen uses short fades.')
          : tr('Windows запрашивает меньше движения. Lumen применяет выбранный режим полностью.', 'Windows requests reduced motion. Lumen uses the full effects of the selected mode.')
        : tr('Применять короткие затухания, когда Windows запрашивает меньше движения.', 'Use short fades when Windows requests reduced motion.')}</small></span>
      <input id="motion-follow-system" type="checkbox" role="switch" checked={value.followSystem}
        onChange={event => commit({ ...value, followSystem: event.currentTarget.checked })} />
    </label>
    {value.mode === 'custom' && <>
    <SettingsSubsection title={tr('Параметры движения', 'Motion parameters')}>
      <SettingRange label={tr('Скорость анимаций', 'Animation speed')} value={value.speed} min={50} max={200}
        initial={defaultMotion.speed} en={en} change={speed => custom({ speed })} />
      <SettingRange label={tr('Интенсивность эффектов', 'Effect intensity')} value={value.intensity} min={0} max={100}
        initial={defaultMotion.intensity} en={en} change={intensity => custom({ intensity })} />
      <label className="settings-row"><span><strong>{tr('Частота кадров эффектов', 'Effect frame rate')}</strong>
        <small>{tr('Для декоративных эффектов. Интерфейс и воспроизведение работают с обычной частотой.', 'Applies to decorative effects. Interface and playback keep their usual refresh rate.')}</small></span>
        <select className="select" value={value.fps} onChange={event => {
          const next = event.currentTarget.value
          custom({ fps: next === 'auto' ? next : Number(next) as MotionFrameRate })
        }}>
          {motionFrameRates.map(fps => <option key={fps} value={fps}>{fps === 'auto' ? tr('Автоматически', 'Automatic') : fps + ' FPS'}</option>)}
        </select>
      </label>
    </SettingsSubsection>
    <SettingsSubsection title={tr('Прокрутка колёсиком', 'Mouse wheel scrolling')}>
      <label className="settings-row"><span><strong>{tr('Плавная прокрутка', 'Smooth scrolling')}</strong></span>
        <input type="checkbox" role="switch" checked={value.wheelScroll.enabled}
          onChange={event => custom({ wheelScroll: { ...value.wheelScroll, enabled: event.currentTarget.checked } })} />
      </label>
      {value.wheelScroll.enabled && ([
        ['speed', 50, 200, 'Скорость прокрутки', 'Scroll speed'],
        ['smoothing', 0, 100, 'Интенсивность сглаживания', 'Scroll smoothing'],
        ['inertia', 0, 100, 'Сила инерции', 'Scroll momentum'],
      ] as const).map(([key, min, max, ru, english]) =>
        <SettingRange key={key} label={tr(ru, english)} value={value.wheelScroll[key]} min={min} max={max}
          initial={defaultWheelScroll[key]} en={en}
          change={next => custom({ wheelScroll: { ...value.wheelScroll, [key]: next } })} />)}
    </SettingsSubsection>
    <SettingsSubsection title={tr('Группы анимаций', 'Animation groups')}>
      {motionGroups.map(group => <label className="settings-row" key={group}><span><strong>{tr(...names[group])}</strong></span>
        <input type="checkbox" role="switch" checked={value.groups[group]} onChange={event =>
          custom({ groups: { ...value.groups, [group]: event.currentTarget.checked } })} />
      </label>)}
    </SettingsSubsection>
    </>}
    <button className="button" type="button" onClick={() => commit(defaultMotion)}>
      <RotateCcw size={15} />{tr('Сбросить настройки анимаций', 'Reset animation settings')}
    </button>
    {error && <p className="settings-feedback" role="status">{tr('Не удалось сохранить анимации.', 'Could not save motion settings.')}</p>}
  </div>
}
