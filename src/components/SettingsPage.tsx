import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Check, Cloud, Download, FolderOpen, Keyboard, Monitor, Network, Palette, RotateCcw, Settings, Upload } from 'lucide-react'
import { ZapretPage } from './zapret/ZapretPage'
import { acceptPreferences, usePreferences } from '../store/preferences'
import { useLibrary } from '../store/useLibrary'
import type { TransferDirection, TransferKind } from '../types/desktop'
import { defaults, fullscreenDefaults, fullscreenGlowDefaults, fullscreenGlowRanges, fullscreenScaleRange, fullscreenStyles,
  shortcutActions, shortcutOf, showShortcut, type AppSettings, type FullscreenAppearance, type FullscreenStyle,
  type ShortcutAction } from '../types/settings'
import { ImportFolders } from './CollectionPages'
import { PageHeader } from './LibraryPages'
import { ProviderIcon } from './ui'
import { FullscreenPreview } from './Player'
import { ThemePicker } from './ThemePicker'
import { defaultThemeId } from '../themes/ThemeRegistry'
import type { LibraryTrack } from '../types/library'

function Group({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section className="settings-group" id={'settings-' + id}><h2>{title}</h2>{children}</section>
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="settings-row"><span><strong>{label}</strong>{hint && <small>{hint}</small>}</span>{children}</label>
}

const shortcutNames: Record<ShortcutAction, [string, string]> = {
  search: ['Открыть поиск', 'Open search'], play: ['Воспроизведение / пауза', 'Play / pause'],
  mute: ['Выключить / включить звук', 'Toggle mute'], next: ['Следующий трек', 'Next track'],
  previous: ['Предыдущий трек', 'Previous track'], forward: ['Перемотать вперёд', 'Seek forward'], back: ['Перемотать назад', 'Seek back'],
}

const fullscreenStyleNames: Record<FullscreenStyle, [string, string]> = {
  'blurred-artwork': ['Размытая обложка', 'Blurred artwork'],
  'ambient-glow': ['Ambient Glow', 'Ambient Glow'],
}

export function SettingsPage({ openFullscreen, track }: { openFullscreen: () => void; track: LibraryTrack | undefined }) {
  const [zapretOpen, setZapretOpen] = useState(false)
  const settings = usePreferences()
  const { status, library, busy, update, refresh, importBatch } = useLibrary()
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState('')
  const [capturing, setCapturing] = useState<ShortcutAction>()
  const [online, setOnline] = useState(navigator.onLine)
  const [fullscreenDraft, setFullscreenDraft] = useState<Partial<FullscreenAppearance>>({})
  const fullscreenWrite = useRef<Promise<void> | null>(null)
  const appearance = { ...settings, ...fullscreenDraft }
  const tr = (ru: string, en: string) => settings.language === 'en' ? en : ru
  const groups = [
    ['general', tr('Основные', 'General'), Settings], ['appearance', tr('Внешний вид', 'Appearance'), Palette],
    ['local', tr('Локальная музыка', 'Local music'), FolderOpen], ['providers', tr('Провайдеры', 'Providers'), Cloud],
    ['shortcuts', tr('Горячие клавиши', 'Shortcuts'), Keyboard], ['data', tr('Данные и версия', 'Data and version'), Monitor],
  ] as const

  useEffect(() => {
    const check = () => setOnline(navigator.onLine)
    window.addEventListener('online', check)
    window.addEventListener('offline', check)
    return () => { window.removeEventListener('online', check); window.removeEventListener('offline', check) }
  }, [])
  useEffect(() => { void refresh() }, [refresh])

  function change(patch: Partial<AppSettings>) {
    setNotice('')
    void settings.save(patch).catch(() => setNotice(tr('Не удалось сохранить настройку.', 'Could not save the setting.')))
  }
  function changeFullscreen(patch: Partial<FullscreenAppearance>) {
    setNotice('')
    setFullscreenDraft(previous => ({ ...previous, ...patch }))
    const write = settings.save(patch)
    fullscreenWrite.current = write
    void write.catch(() => setNotice(tr('Не удалось сохранить настройку.', 'Could not save the setting.'))).finally(() => {
      if (fullscreenWrite.current === write) {
        fullscreenWrite.current = null
        setFullscreenDraft({})
      }
    })
  }
  function fullscreenRange(key: keyof typeof fullscreenDefaults | keyof typeof fullscreenGlowDefaults, label: string,
    { min, max }: { min: number; max: number }) {
    const value = appearance[key]
    return <Row key={key} label={label}>
      <span className="settings-range">
        <input type="range" min={min} max={max} value={value} aria-label={label} aria-valuetext={value + '%'}
          style={{ '--range-fill': (value - min) / (max - min) * 100 + '%' } as CSSProperties}
          onChange={event => changeFullscreen({ [key]: Number(event.currentTarget.value) })} />
        <output>{value}%</output>
      </span>
    </Row>
  }
  function toggle<K extends keyof AppSettings>(key: K, label: string, hint?: string, disabled = false) {
    return <Row label={label} {...(hint ? { hint } : {})}>
      <input type="checkbox" aria-label={label} checked={Boolean(settings[key])} disabled={disabled}
        onChange={event => change({ [key]: event.currentTarget.checked })} />
    </Row>
  }
  async function operation(run: () => Promise<void>) {
    setPending(true)
    setNotice('')
    try { await run() }
    catch { setNotice(tr('Операция не выполнена. Проверьте выбранный файл или повторите попытку.',
      'The operation failed. Check the selected file or try again.')) }
    finally { setPending(false) }
  }
  function transfer(kind: TransferKind, direction: TransferDirection) {
    if (kind === 'settings' && direction === 'import' &&
        !window.confirm(tr('Заменить текущие настройки из резервной копии?', 'Replace the current settings with a backup?'))) return
    void operation(async () => {
      const result = await window.lumen.transfer(kind, direction)
      if (!result) return
      if (result.settings) acceptPreferences(result.settings)
      if (direction === 'import') await refresh()
      setNotice(result.missing
        ? tr(`Импорт завершён. Не найдено треков: ${result.missing}.`, `Import completed. Tracks not found: ${result.missing}.`)
        : direction === 'import' ? tr('Импорт завершён.', 'Import completed.') : tr('Файл сохранён.', 'File saved.'))
    })
  }

  if (zapretOpen) return <ZapretPage back={() => setZapretOpen(false)}/>
  return <div className="settings-page">
    <PageHeader title={tr('Настройки', 'Settings')} />
    <nav className="toolbar settings-index" aria-label={tr('Разделы настроек', 'Settings sections')}>
      {groups.map(([id, label, Icon]) => <button type="button" className="button" key={id}
        onClick={() => document.getElementById('settings-' + id)?.scrollIntoView({ block: 'start' })}><Icon size={14} />{label}</button>)}
      <button type="button" className="button" onClick={() => setZapretOpen(true)}><Network size={14}/>Zapret</button>
    </nav>
    {notice && <p className="settings-feedback" role="status">{notice}</p>}
    <Group id="general" title={groups[0][1]}>
      <Row label={tr('Язык приложения', 'App language')}>
        <select className="select" value={settings.language} onChange={event => change({ language: event.currentTarget.value === 'en' ? 'en' : 'ru' })}>
          <option value="ru">Русский</option><option value="en">English</option>
        </select>
      </Row>
      {toggle('login', tr('Запуск вместе с Windows', 'Start with Windows'),
        status?.systemLogin ? undefined : tr('Доступно в установленной версии Windows.', 'Available in the packaged Windows app.'), !status?.systemLogin)}
      {toggle('minimizeToTray', tr('Сворачивать в системный трей', 'Minimize to the system tray'))}
      <Row label={tr('При закрытии окна', 'When closing the window')}>
        <select className="select" value={settings.close} onChange={event => change({ close: event.currentTarget.value === 'tray' ? 'tray' : 'quit' })}>
          <option value="quit">{tr('Выйти из Lumen', 'Quit Lumen')}</option><option value="tray">{tr('Оставить в трее', 'Keep in the tray')}</option>
        </select>
      </Row>
      {toggle('restoreTrack', tr('Восстанавливать последний трек и позицию', 'Restore last track and position'))}
      {toggle('restoreQueue', tr('Восстанавливать очередь', 'Restore the queue'))}
    </Group>
    <Group id="appearance" title={groups[1][1]}>
      <ThemePicker label={tr('Темы оформления', 'Themes')} select={theme => change({ theme })} />
      {settings.theme === defaultThemeId && <>
      <Row label={tr('Акцент', 'Accent color')}>
        <input type="color" value={settings.accent} onChange={event => change({ accent: event.currentTarget.value })} />
      </Row>
      <Row label={tr('Основной фон', 'Main background')}>
        <input type="color" value={settings.background} onChange={event => change({ background: event.currentTarget.value })} />
      </Row>
      </>}
      <Row label={tr('Масштаб интерфейса', 'Interface scale')}>
        <select className="select" value={settings.scale} onChange={event => change({ scale: Number(event.currentTarget.value) })}>
          {[...new Set([80, 90, 100, 110, 125, settings.scale])].sort((a, b) => a - b).map(value =>
            <option key={value} value={value}>{value}%</option>)}
        </select>
      </Row>
      {toggle('compact', tr('Компактный режим', 'Compact mode'), tr('Уменьшает высоту строк и отступы.', 'Reduces row height and spacing.'))}
      {toggle('collapsed', tr('Компактная боковая панель', 'Collapse the sidebar'))}
      {toggle('panel', tr('Показывать правую панель', 'Show the right panel'),
        tr('На узких окнах панель открывается по кнопке.', 'On narrow windows, open the panel from its toolbar button.'))}
      {toggle('glow', tr('Использовать цвет обложки', 'Use artwork colors'))}
      <Row label={tr('Интенсивность свечения', 'Artwork glow intensity')}>
        <span className="settings-range"><input type="range" min={0} max={100} value={settings.glowIntensity} disabled={!settings.glow}
          onChange={event => change({ glowIntensity: Number(event.currentTarget.value) })} /><output>{settings.glowIntensity}%</output></span>
      </Row>
      {toggle('animations', tr('Анимации', 'Animations'))}
      {settings.theme === defaultThemeId && <button className="button" type="button" onClick={() => change({ accent: defaults.accent, background: defaults.background })}>
        <RotateCcw size={15} />{tr('Восстановить палитру', 'Reset colors')}
      </button>}
      <section className="settings-fullscreen" aria-labelledby="settings-fullscreen-heading">
        <h3 id="settings-fullscreen-heading">{tr('Полноэкранный плеер', 'Fullscreen player')}</h3>
        <fieldset className="fullscreen-style-picker">
          <legend>{tr('Стиль плеера', 'Player style')}</legend>
          <div className="fullscreen-style-options">
            {fullscreenStyles.map(style => <label key={style} className="fullscreen-style-option">
              <input type="radio" name="fullscreen-style" value={style} checked={appearance.fullscreenStyle === style}
                onChange={() => changeFullscreen({ fullscreenStyle: style })} />
              <span className="fullscreen-style-card">
                <span className="fullscreen-style-miniature" data-style={style} aria-hidden="true"><i /></span>
                <span>{tr(...fullscreenStyleNames[style])}</span>
                <Check className="fullscreen-style-check" size={15} aria-hidden="true" />
              </span>
            </label>)}
          </div>
        </fieldset>
        <Row label={tr('Цвет фона', 'Background color')}>
          <select className="select" value={appearance.fullscreenBackgroundSource}
            onChange={event => changeFullscreen({ fullscreenBackgroundSource: event.currentTarget.value === 'theme' ? 'theme' : 'artwork' })}>
            <option value="artwork">{tr('Цвет обложки', 'Artwork color')}</option>
            <option value="theme">{tr('Цвет темы', 'Theme color')}</option>
          </select>
        </Row>
        <FullscreenPreview appearance={appearance} glow={settings.glow && settings.glowIntensity > 0} track={track} />
        <div className="fullscreen-preview-actions">
          <button id="open-fullscreen-preview" className="button" type="button" onClick={() => {
            const write = fullscreenWrite.current
            if (write) void write.then(openFullscreen, () => {})
            else openFullscreen()
          }}><Monitor size={15} />{tr('Открыть полноэкранный плеер', 'Open fullscreen player')}</button>
        </div>
        {([
          ['fullscreenScale', tr('Масштаб всего плеера', 'Player scale')],
          ['fullscreenCover', tr('Размер обложки', 'Artwork size')],
          ['fullscreenText', tr('Размер названия и исполнителя', 'Title and artist size')],
          ['fullscreenControls', tr('Размер кнопок управления', 'Playback button size')],
          ['fullscreenProgress', tr('Ширина полосы прогресса', 'Progress bar width')],
        ] as const).map(([key, label]) => fullscreenRange(key, label, fullscreenScaleRange))}
        <button className="button" type="button" onClick={() => changeFullscreen(fullscreenDefaults)}>
          <RotateCcw size={15} />{tr('Сбросить настройки', 'Reset sizing')}
        </button>
        {appearance.fullscreenStyle === 'ambient-glow' && <fieldset className="fullscreen-glow-settings">
          <legend>Ambient Glow</legend>
          {([
            ['fullscreenGlowIntensity', tr('Интенсивность свечения', 'Glow intensity')],
            ['fullscreenGlowSize', tr('Размер области свечения', 'Glow area size')],
            ['fullscreenGlowBlur', tr('Размытие свечения', 'Glow blur')],
          ] as const).map(([key, label]) => fullscreenRange(key, label, fullscreenGlowRanges[key]))}
          <button className="button" type="button" onClick={() => changeFullscreen(fullscreenGlowDefaults)}>
            <RotateCcw size={15} />{tr('Сбросить свечение', 'Reset glow')}
          </button>
        </fieldset>}
      </section>
    </Group>
    <Group id="local" title={groups[2][1]}>
      <div className="toolbar">
        <button className="button" type="button" disabled={busy || settings.disabledProviders.includes('local')} onClick={() => { void importBatch(true) }}>
          <FolderOpen size={15} />{tr('Добавить папки', 'Add folders')}
        </button>
      </div>
      <ImportFolders disabled={settings.disabledProviders.includes('local')} />
      {toggle('autoScan', tr('Автоматически обнаруживать новые файлы', 'Automatically discover new files'),
        tr('Проверяет сохранённые папки, пока Lumen работает.', 'Checks saved folders while Lumen is running.'))}
      <button className="button" type="button" disabled={pending} onClick={() => { void operation(async () => {
        const count = await window.lumen.clearArtwork()
        setNotice(tr(`Удалено неиспользуемых обложек: ${count}.`, `Unused covers removed: ${count}.`))
      }) }}>{tr('Очистить кэш обложек', 'Clear artwork cache')}</button>
    </Group>
    <Group id="providers" title={groups[3][1]}>
      {status?.providerStatus?.map(provider => {
        const enabled = !settings.disabledProviders.includes(provider.id)
        const needsNetwork = !provider.capabilities.offline
        const name = provider.id === 'local' ? tr('Локальные файлы', 'Local files') : provider.name
        const capabilities = [
          ['playback', tr('Воспроизведение', 'Playback')], ['search', tr('Поиск', 'Search')], ['auth', tr('Аккаунт', 'Account')],
          ['offline', tr('Офлайн', 'Offline')], ['seek', tr('Перемотка', 'Seeking')], ['volume', tr('Громкость', 'Volume')],
          ['metadata', tr('Метаданные', 'Metadata')],
        ] as const
        return <article className="settings-provider" key={provider.id}>
          <label className="settings-row"><span className="settings-provider-name"><ProviderIcon provider={provider.id} size={19} />
            <strong>{name}</strong></span>
            <input type="checkbox" aria-label={tr('Включить', 'Enable') + ' ' + name} checked={enabled} disabled={pending}
              onChange={event => {
                const checked = event.currentTarget.checked
                void operation(async () => {
                  await settings.save({ disabledProviders: checked ? settings.disabledProviders.filter(id => id !== provider.id) :
                    [...settings.disabledProviders, provider.id] })
                  await refresh()
                })
              }} /></label>
          <p className="settings-note">{!enabled ? tr('Отключён', 'Disabled') : needsNetwork && !online ? tr('Нет сети', 'Offline') :
            provider.connection === 'unavailable' ? tr('Состояние входа недоступно', 'Account status unavailable') :
              provider.searchAvailable === false ? tr('Включён · последний поиск не ответил', 'Enabled · last search failed') :
                tr('Включён', 'Enabled') + (needsNetwork ? tr(' · требуется интернет', ' · internet required') : '')}</p>
          <p className="settings-note">{!provider.capabilities.auth ? tr('Вход и личные ключи не требуются.', 'No sign-in or personal keys required.') :
            provider.connection === 'connected' ? tr('Аккаунт подключён.', 'Account connected.') :
              tr('Подключите аккаунт через провайдера.', 'Connect your account through the provider.')}</p>
          <ul className="settings-capabilities">{capabilities.filter(([cap]) => provider.capabilities[cap]).map(([cap, label]) =>
            <li key={cap}>{label}</li>)}</ul>
          {provider.capabilities.auth && enabled && <button className="button" type="button" disabled={pending} onClick={() => { void operation(async () => {
            await window.lumen.providerAccess(provider.id, provider.connection === 'connected' ? 'signOut' : 'signIn')
            await refresh()
          }) }}>{provider.connection === 'connected' ? tr('Отключить аккаунт', 'Disconnect account') :
            tr('Подключить аккаунт', 'Connect account')}</button>}
        </article>
      })}
    </Group>
    <Group id="shortcuts" title={groups[4][1]}>
      {toggle('hotkeys', tr('Горячие клавиши в окне', 'In-app shortcuts'))}
      {shortcutActions.map(action => <div className="settings-row" key={action}>
        <strong>{tr(...shortcutNames[action])}</strong>
        <span className="toolbar">
          <button className="button" type="button" aria-pressed={capturing === action} onBlur={() => setCapturing(undefined)}
            onClick={() => setCapturing(action)} onKeyDown={event => {
              if (capturing !== action) return
              event.preventDefault()
              event.stopPropagation()
              if (event.code === 'Escape') { setCapturing(undefined); return }
              const binding = event.code === 'Backspace' || event.code === 'Delete' ? '' : shortcutOf(event)
              if (binding || ['Backspace', 'Delete'].includes(event.code)) {
                change({ shortcuts: { ...settings.shortcuts, [action]: binding } })
                setCapturing(undefined)
              }
            }}>{capturing === action ? tr('Нажмите клавишу', 'Press a key') :
              showShortcut(settings.shortcuts[action], tr('Не назначено', 'Unassigned'))}</button>
        </span>
      </div>)}
      <p className="settings-note">{tr('Esc — отмена, Delete — очистить комбинацию.', 'Esc cancels. Delete clears the binding.')}</p>
      <button className="button" type="button" onClick={() => change({ shortcuts: defaults.shortcuts })}>
        {tr('Вернуть стандартные комбинации', 'Reset shortcuts')}
      </button>
    </Group>
    <Group id="data" title={groups[5][1]}>
      <Row label={tr('Записывать историю прослушиваний', 'Record listening history')}>
        <input type="checkbox" checked={library.historyEnabled} onChange={event => {
          void update({ kind: 'historyEnabled', value: event.currentTarget.checked })
        }} />
      </Row>
      <button className="button" type="button" disabled={!library.history.length} onClick={() => {
        if (window.confirm(tr('Очистить историю прослушиваний?', 'Clear listening history?'))) void update({ kind: 'clearHistory' })
      }}>{tr('Очистить историю', 'Clear history')}</button>
      <div className="settings-transfer">
        {(['playlists', 'settings'] as const).map(kind => <div className="settings-row" key={kind}>
          <strong>{kind === 'playlists' ? tr('Плейлисты Lumen', 'Lumen playlists') : tr('Настройки Lumen', 'Lumen settings')}</strong>
          <div className="toolbar">
            <button className="button" type="button" disabled={pending} onClick={() => transfer(kind, 'export')}>
              <Download size={15} />{tr('Экспорт', 'Export')}</button>
            <button className="button" type="button" disabled={pending} onClick={() => transfer(kind, 'import')}>
              <Upload size={15} />{tr('Импорт', 'Import')}</button>
          </div>
        </div>)}
      </div>
      <p className="settings-note">Lumen {status?.version ?? ''}</p>
      <button className="button" type="button" disabled={pending} onClick={() => {
        if (!window.confirm(tr('Сбросить настройки Lumen? Треки, плейлисты и история сохранятся.',
          'Reset Lumen settings? Tracks, playlists and history will be kept.'))) return
        void operation(async () => { await settings.save('reset'); await refresh(); setNotice(tr('Настройки сброшены.', 'Settings reset.')) })
      }}><RotateCcw size={15} />{tr('Сбросить настройки', 'Reset settings')}</button>
    </Group>
  </div>
}
