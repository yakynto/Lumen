import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ExternalLink, RotateCcw } from 'lucide-react'
import { usePreferences } from '../store/preferences'
import type { OverlayStatus } from '../types/overlay'
import { overlayAccelerator, overlayDefaults, overlayModes, overlayPositions, overlayRanges,
  type OverlaySettings as Preferences } from '../types/overlaySettings'
import { shortcutOf, showShortcut } from '../types/settings'
import { SettingRange } from './SettingsControls'

const modes = {
  compact: ['Компактный', 'Compact'], standard: ['Стандартный', 'Standard'], expanded: ['Расширенный', 'Expanded'],
} as const
const positions = {
  'top-left': ['Слева сверху', 'Top left'], 'top-right': ['Справа сверху', 'Top right'],
  'bottom-left': ['Слева снизу', 'Bottom left'], 'bottom-right': ['Справа снизу', 'Bottom right'],
  center: ['По центру', 'Center'],
} as const
type RangeKey = keyof typeof overlayRanges

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="settings-row"><span><strong>{label}</strong>{hint && <small>{hint}</small>}</span>{children}</label>
}

export function OverlaySettings({ active }: { active: boolean }) {
  const overlay = usePreferences(state => state.overlay)
  const save = usePreferences(state => state.save)
  const en = usePreferences(state => state.language === 'en')
  const [status, setStatus] = useState<OverlayStatus>()
  const [capturing, setCapturing] = useState(false)
  const [message, setMessage] = useState('')
  const [draft, setDraft] = useState<Partial<Record<RangeKey, number>>>({})
  const pending = useRef(new Map<RangeKey, ReturnType<typeof setTimeout>>())
  const tr = (ru: string, english: string) => en ? english : ru
  const api = window.lumen.overlay

  useEffect(() => {
    if (!active) return
    let current = true
    const unsubscribe = api.onStatus(setStatus)
    void api.status().then(value => { if (current) setStatus(value) }).catch(() => {})
    return () => { current = false; unsubscribe() }
  }, [active, api])

  useEffect(() => {
    if (!capturing) return
    void api.capture(true).catch(() => {})
    const stop = () => setCapturing(false)
    window.addEventListener('blur', stop)
    return () => {
      window.removeEventListener('blur', stop)
      void api.capture(false).catch(() => {})
    }
  }, [capturing, api])

  async function change(patch: Partial<Preferences>) {
    setMessage('')
    try { await save({ overlay: patch }) }
    catch (error) {
      const conflict = String(error).includes('LUMEN_OVERLAY_SHORTCUT_CONFLICT')
      setMessage(conflict ? tr('Сочетание уже занято. Выберите другое.', 'This shortcut is already in use. Choose another.') :
        tr('Не удалось сохранить настройки оверлея.', 'Could not save overlay settings.'))
    }
  }

  function range(key: RangeKey, label: string, unit = '%') {
    const [min, max] = overlayRanges[key]
    return <SettingRange label={label} value={draft[key] ?? overlay[key]} min={min} max={max} initial={overlayDefaults[key]}
      en={en} unit={unit} change={value => {
        setDraft(previous => ({ ...previous, [key]: value }))
        clearTimeout(pending.current.get(key))
        pending.current.set(key, setTimeout(() => {
          pending.current.delete(key)
          void change({ [key]: value }).finally(() => {
            if (!pending.current.has(key)) setDraft(previous => {
              if (previous[key] !== value) return previous
              const next = { ...previous }
              delete next[key]
              return next
            })
          })
        }, 120))
      }} />
  }

  function toggle(key: 'enabled' | 'remember' | 'pinned' | 'passthrough' | 'nowPlaying', label: string, hint?: string) {
    return <Row label={label} hint={hint ?? ''}>
      <input type="checkbox" role="switch" checked={overlay[key]} onChange={event => void change({ [key]: event.currentTarget.checked })} />
    </Row>
  }

  return <>
    {toggle('enabled', tr('Включить Lumen Overlay', 'Enable Lumen Overlay'))}
    <div className="settings-row">
      <span><strong>{tr('Глобальное сочетание клавиш', 'Global shortcut')}</strong>
        <small>{tr('Ctrl или Alt с клавишей. Esc отменяет ввод.', 'Use Ctrl or Alt with a key. Esc cancels.')}</small></span>
      <button className="button" type="button" aria-pressed={capturing} onClick={() => setCapturing(true)}
        onBlur={() => setCapturing(false)} onKeyDown={event => {
          if (!capturing) return
          event.preventDefault()
          event.stopPropagation()
          if (event.code === 'Escape') { setCapturing(false); return }
          const value = shortcutOf(event)
          if (!overlayAccelerator(value)) return
          setCapturing(false)
          void api.capture(false).then(() => change({ shortcut: value })).catch(() => {})
        }}>{capturing ? tr('Нажмите сочетание', 'Press a shortcut') : showShortcut(overlay.shortcut, '')}</button>
    </div>
    {status?.shortcut === 'conflict' && <p className="settings-note" role="status">{tr(
      'Глобальное сочетание недоступно. Назначьте другое или откройте оверлей кнопкой ниже.',
      'The global shortcut is unavailable. Choose another or open the overlay with the button below.')}</p>}
    <Row label={tr('Режим отображения', 'Display mode')}>
      <select className="select" value={overlay.mode} onChange={event => {
        const mode = overlayModes.find(mode => mode === event.currentTarget.value)
        if (mode) void change({ mode })
      }}>{overlayModes.map(mode => <option key={mode} value={mode}>{tr(modes[mode][0], modes[mode][1])}</option>)}</select>
    </Row>
    {range('scale', tr('Масштаб', 'Scale'))}
    {range('opacity', tr('Непрозрачность', 'Opacity'))}
    {range('blur', tr('Размытие подложки', 'Backdrop blur'))}
    <Row label={tr('Положение на экране', 'Screen position')}>
      <select className="select" value={overlay.position} onChange={event => {
        const position = overlayPositions.find(position => position === event.currentTarget.value)
        if (position) void change({ position, location: null })
      }}>{overlayPositions.map(position => <option key={position} value={position}>{tr(positions[position][0], positions[position][1])}</option>)}</select>
    </Row>
    <Row label={tr('Монитор', 'Monitor')} hint={tr('Автоматический выбор использует монитор под курсором.',
      'Automatic selection uses the monitor under the pointer.')}>
      <select className="select" value={overlay.monitor ?? ''} onChange={event => {
        const value = event.currentTarget.value
        void change({ monitor: value ? Number(value) : null, location: null })
      }}>
        <option value="">{tr('Автоматически', 'Automatic')}</option>
        {status?.monitors.map(({ id, label, primary }, index) => <option key={id} value={id}>
          {label || tr('Монитор', 'Monitor') + ' ' + (index + 1)}{primary ? tr(' · основной', ' · primary') : ''}
        </option>)}
        {overlay.monitor !== null && !status?.monitors.some(monitor => monitor.id === overlay.monitor) &&
          <option value={overlay.monitor}>{tr('Монитор отключён', 'Disconnected monitor')}</option>}
      </select>
    </Row>
    {toggle('remember', tr('Запоминать последнее положение', 'Remember last position'))}
    {toggle('pinned', tr('Закрепить поверх окон', 'Keep above other windows'))}
    {toggle('passthrough', tr('Сквозные клики', 'Click-through'), tr(
      'Глобальное сочетание или кнопка «Открыть оверлей» возвращает управление.',
      'Use the global shortcut or Open overlay to regain control.'))}
    {range('autoHide', tr('Автоскрытие (0 — выключено)', 'Auto-hide (0 is off)'), tr(' с', ' s'))}
    {toggle('nowPlaying', tr('Lumen Now Playing', 'Lumen Now Playing'), tr('Уведомление при смене трека.', 'Show a notification when the track changes.'))}
    {range('notificationSeconds', tr('Длительность уведомления', 'Notification duration'), tr(' с', ' s'))}
    {message && <p className="settings-feedback" role="status">{message}</p>}
    <div className="toolbar">
      <button className="button" type="button" disabled={!overlay.enabled} onClick={() => {
        void api.preview().catch(() => setMessage(tr('Не удалось открыть оверлей.', 'Could not open the overlay.')))
      }}><ExternalLink size={15} />{tr('Открыть оверлей', 'Open overlay')}</button>
      <button className="button" type="button" onClick={() => {
        pending.current.forEach(timer => clearTimeout(timer))
        pending.current.clear()
        setDraft({})
        setMessage('')
        void save('reset-overlay').catch(() =>
          setMessage(tr('Не удалось сбросить настройки оверлея.', 'Could not reset overlay settings.')))
      }}><RotateCcw size={15} />{tr('Сбросить настройки оверлея', 'Reset overlay settings')}</button>
    </div>
  </>
}
