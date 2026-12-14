import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Activity, AudioLines, ChartNoAxesColumn, Check, Cloud, Database, Download, FolderOpen, Keyboard, Layers, Monitor, Network,
  Palette, Sparkles, Play, RotateCcw, Search, Settings, Upload } from 'lucide-react'
import { ZapretPage } from './zapret/ZapretPage'
import { acceptPreferences, usePreferences } from '../store/preferences'
import { useLibrary } from '../store/useLibrary'
import { resetListeningStatistics } from '../store/usePlayback'
import type { TransferDirection, TransferKind } from '../types/desktop'
import { defaults, fullscreenDefaults, fullscreenGlowDefaults, fullscreenGlowRanges, fullscreenScaleRange, fullscreenStyles,
  shortcutActions, shortcutOf, showShortcut, type AppSettings, type FullscreenAppearance, type FullscreenStyle,
  type ShortcutAction } from '../types/settings'
import { ImportFolders } from './CollectionPages'
import { LocalTrackRemoval } from './LocalTrackRemoval'
import { ProviderIcon } from './ui'
import { FullscreenPreview } from './Player'
import { LayoutLibrary } from './LayoutLibrary'
import { ThemePicker } from './ThemePicker'
import { CustomThemes } from './CustomThemes'
import { defaultThemeId } from '../themes/ThemeRegistry'
import type { LibraryTrack } from '../types/library'
import { SettingRange, SettingsSubsection } from './SettingsControls'
import { WaveSettings } from './WaveSettings'
import { MotionSettings } from './MotionSettings'
import { OverlaySettings } from './OverlaySettings'
import { MetadataSettings } from './Metadata'
import { LyricsSettings } from './LyricsSettings'
import '../renderer/settingsWorkspace.css'
import { EffectsSettings } from './EffectsSettings'

const categories = [
  ['general', 'Основные', 'General', Settings], ['appearance', 'Внешний вид', 'Appearance', Palette],
  ['motion', 'Анимации', 'Animations', Activity], ['effects', 'Lumen Effects', 'Lumen Effects', Sparkles],
  ['playback', 'Воспроизведение', 'Playback', Play], ['fullscreen', 'Полноэкранный плеер', 'Fullscreen player', Monitor],
  ['overlay', 'Оверлей', 'Overlay', Layers],
  ['wave', 'Lumen Wave', 'Lumen Wave', AudioLines], ['local', 'Локальная музыка', 'Local music', FolderOpen],
  ['metadata', 'Lumen Metadata', 'Lumen Metadata', Database],
  ['lyrics', 'Тексты песен', 'Lyrics', AudioLines],
  ['providers', 'Провайдеры', 'Providers', Cloud], ['shortcuts', 'Горячие клавиши', 'Shortcuts', Keyboard],
  ['statistics', 'Статистика', 'Statistics', ChartNoAxesColumn], ['zapret', 'Zapret', 'Zapret', Network],
  ['data', 'Данные и версия', 'Data and version', Database],
] as const
type Category = typeof categories[number][0]
const selectionKey = 'lumen-settings-category'
const SettingsCategory = createContext<Category>('general')
const searchTerms = [
  ['язык', 'language', 'локализация перевод locale'],
  ['системный трей', 'system tray', 'уведомления свернуть minimize notification'],
  ['прогресс', 'progress', 'таймлайн шкала позиция timeline scrubber'],
  ['облож', 'artwork', 'картинка альбом фото cover image'],
  ['цвет', 'color', 'оттенок палитра hex palette hue'],
  ['журнал', 'history', 'история статистика журнал listening log'],
  ['клавиш', 'shortcut', 'сочетание хоткей keyboard hotkey'],
  ['автоматически обнаруживать', 'discover new files', 'автосканирование сканировать rescan autoscan'],
  ['сбросить', 'reset', 'восстановить по умолчанию default restore'],
  ['анимац', 'animation', 'motion плавность эффекты переходы скорость reduced motion'],
] as const
const normalize = (value: string) => value.toLocaleLowerCase().replaceAll('ё', 'е').trim()
type Result = { category: Category; title: string; element?: HTMLElement; editor?: string; subsection?: string }
const specialistResults = [
  ['appearance', 'Фоновое изображение', 'Background image', 'фото обои загрузить PNG JPEG WebP видео анимация GIF MP4 MOV WebM'],
  ['appearance', 'Цветокоррекция', 'Color correction', 'яркость изображения насыщенность инверсия цветов brightness saturation invert'],
  ['appearance', 'Размер и расположение', 'Size and placement', 'масштаб изображения положение отражение режим заполнения fit scale flip'],
  ['appearance', 'Цвета интерфейса', 'Interface colors', 'редактор пользовательских тем палитра автоматический ручной accent HEX palette'],
  ['appearance', 'Прозрачность и визуальные эффекты', 'Transparency and effects', 'прозрачность панелей затемнение размытие фона blur darken opacity'],
  ['zapret', 'Основные', 'Overview', 'папка установки состояние выбор folder'],
  ['zapret', 'Режимы', 'Profiles', 'профили profiles режим'],
  ['zapret', 'Службы', 'Services', 'служба состояние драйвер service status'],
  ['zapret', 'Дополнительные настройки', 'Advanced', 'дополнительные настройки параметры'],
  ['zapret', 'Обновления', 'Updates', 'релизы версия updates'],
  ['zapret', 'Диагностика и тестирование', 'Diagnostics', 'тесты отчёт диагностика diagnostics report'],
  ['zapret', 'Журнал событий', 'Event log', 'логи журнал log'],
] as const

function Group({ id, title, children }: { id: Category; title: string; children: ReactNode }) {
  const active = useContext(SettingsCategory) === id
  return <section className="settings-group" id={'settings-' + id} hidden={!active} tabIndex={-1}>
    <h2>{title}</h2>{children}</section>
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

export function SettingsPage({ openFullscreen, openLayout, track, removeTrack }: {
  openFullscreen: () => void; openLayout: () => void; track: LibraryTrack | undefined; removeTrack: (track: LibraryTrack) => void
}) {
  const [category, selectCategory] = useState<Category>(() => {
    try { return categories.find(([id]) => id === localStorage.getItem(selectionKey))?.[0] ?? 'general' }
    catch { return 'general' }
  })
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Result[]>([])
  const [highlight, setHighlight] = useState<Result>()
  const content = useRef<HTMLDivElement>(null)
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
  const title = (id: Category) => {
    const [, ru, en] = categories.find(item => item[0] === id)!
    return tr(ru, en)
  }
  function navigate(id: Category, result?: Result) {
    selectCategory(id)
    setQuery('')
    setHighlight(result)
    try { localStorage.setItem(selectionKey, id) } catch { /* Optional navigation memory. */ }
  }
  useLayoutEffect(() => {
    content.current?.scrollTo(0, 0)
    if (highlight?.editor) {
      window.dispatchEvent(new CustomEvent('lumen-theme-editor', { detail: highlight.editor }))
      return
    }
    const node = highlight?.subsection ? [...(content.current?.querySelectorAll<HTMLButtonElement>('.zap-nav button') ?? [])]
      .find(button => button.textContent?.trim() === highlight.subsection) : highlight?.element
    if (!node?.isConnected) return
    if (highlight?.subsection) node.click()
    for (let parent = node.parentElement; parent && parent !== content.current; parent = parent.parentElement) {
      if (parent instanceof HTMLDetailsElement) parent.open = true
    }
    node.classList.add('settings-match')
    node.scrollIntoView({ block: 'center', behavior: 'instant' })
    const target = node.matches('button, input, select, summary') ? node : node.querySelector<HTMLElement>('input,select,button,summary')
    if (target && !target.matches(':disabled')) target.focus({ preventScroll: true })
    else { node.tabIndex = -1; node.focus({ preventScroll: true }) }
    return () => node.classList.remove('settings-match')
  }, [category, highlight])
  useEffect(() => {
    const words = normalize(query).split(/\s+/).filter(Boolean)
    if (!words.length || !content.current) { setResults([]); return }
    const found: Result[] = []
    for (const [id, ru, en] of categories) {
      const section = content.current.querySelector('#settings-' + id)
      const candidates = section?.querySelectorAll<HTMLElement>('.settings-row, .wave-setting, .settings-group > button, .toolbar > button, summary, legend, .settings-group > h2') ?? []
      for (const element of candidates) {
        if (element.matches('button') && element.closest('.settings-row') && !element.closest('.settings-transfer')) continue
        const label = element.querySelector('strong, .wave-setting > span')?.textContent ?? element.textContent
        if (!label?.trim()) continue
        const description = normalize([label, element.querySelector('small')?.textContent, element.getAttribute('title')].join(' '))
        const synonyms = searchTerms.filter(([left, right]) => description.includes(left) || description.includes(right)).map(row => row.join(' '))
        const haystack = normalize([description, ...synonyms, ru, en].join(' '))
        if (words.every(word => haystack.includes(word))) found.push({ category: id, title: label.trim(), element })
      }
    }
    for (const [id, ru, en, keys] of specialistResults) {
      if (words.every(word => normalize([ru, en, keys, id === 'zapret' ? 'Zapret' : ''].join(' ')).includes(word))) {
        found.unshift(id === 'appearance' ? { category: id, title: tr(ru, en), editor: tr(ru, en) } :
          { category: id, title: tr(ru, en), subsection: ru })
      }
    }
    setResults(found.sort((a, b) => Number(normalize(b.title).includes(normalize(query))) -
      Number(normalize(a.title).includes(normalize(query)))).slice(0, 24))
  }, [query, settings.language])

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
    return <SettingRange key={key} label={label} min={min} max={max} initial={defaults[key]} value={appearance[key]}
      en={settings.language === 'en'} change={value => changeFullscreen({ [key]: value })} />
  }
  function toggle<K extends keyof AppSettings>(key: K, label: string, hint?: string, disabled = false) {
    return <Row label={label} {...(hint ? { hint } : {})}>
      <input type="checkbox" role="switch" aria-label={label} checked={Boolean(settings[key])} disabled={disabled}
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

  return <div className="settings-page settings-workspace">
    <aside className="settings-rail">
      <h1>{tr('Настройки', 'Settings')}</h1>
      <label className="settings-search"><Search size={16} aria-hidden="true" />
        <input type="search" value={query} aria-label={tr('Поиск настроек', 'Search settings')}
          placeholder={tr('Поиск настроек', 'Search settings')} onChange={event => setQuery(event.currentTarget.value)}
          onKeyDown={event => { if (event.key === 'Enter' && results[0]) navigate(results[0].category, results[0]) }} />
      </label>
      {query.trim() && <div className="settings-results" aria-label={tr('Результаты поиска', 'Search results')}>
        {!results.length && <p role="status">{tr('Ничего не найдено', 'No results')}</p>}
        {results.map((result, index) => <button key={result.category + index} type="button"
          onClick={() => navigate(result.category, result)}><strong>{result.title}</strong><small>{title(result.category)}</small></button>)}
      </div>}
      <nav className="settings-index" aria-label={tr('Разделы настроек', 'Settings sections')}>
        {categories.map(([id,, , Icon]) => <button className="button" type="button" key={id} data-category={id}
          aria-current={category === id ? 'page' : undefined}
          aria-label={title(id)} title={title(id)} onClick={() => navigate(id)}>
          <span className="settings-active-marker" aria-hidden="true" />
          <Icon size={17} aria-hidden="true" /><span>{title(id)}</span>
        </button>)}
      </nav>
    </aside>
    <div className="settings-content" ref={content} role="region" aria-label={title(category)}>
    <SettingsCategory.Provider value={category}>
    {notice && <p className="settings-feedback" role="status">{notice}</p>}
    <Group id="general" title={title('general')}>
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
    </Group>
    <Group id="playback" title={title('playback')}>
      {toggle('restoreTrack', tr('Восстанавливать последний трек и позицию', 'Restore last track and position'))}
      {toggle('restoreQueue', tr('Восстанавливать очередь', 'Restore the queue'))}
      {'preservesPitch' in HTMLMediaElement.prototype &&
        toggle('preservePitch', tr('Сохранять высоту тона', 'Preserve pitch'),
          tr('Сохраняет исходную высоту звука при изменении скорости локальных треков.',
            'Keeps the original pitch when changing the speed of local tracks.'))}
    </Group>
    <Group id="appearance" title={title('appearance')}>
      <SettingsSubsection title={tr('Стандартные темы', 'Standard themes')}>
      <ThemePicker label={tr('Темы оформления', 'Themes')} select={theme => change({ theme })} />
      </SettingsSubsection>
      <SettingsSubsection title={tr('Пользовательские темы', 'Custom themes')}>
      <CustomThemes tr={tr} />
      </SettingsSubsection>
      <SettingsSubsection title={tr('Настройки интерфейса', 'Interface')}>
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
      {settings.theme === defaultThemeId && <button className="button" type="button" onClick={() => change({ accent: defaults.accent, background: defaults.background })}>
        <RotateCcw size={15} />{tr('Восстановить палитру', 'Reset colors')}
      </button>}
      </SettingsSubsection>
      <SettingsSubsection title={tr('Боковые панели', 'Side panels')}>
      {toggle('collapsed', tr('Компактная боковая панель', 'Collapse the sidebar'))}
      {toggle('panel', tr('Показывать правую панель', 'Show the right panel'),
        tr('На узких окнах панель открывается по кнопке.', 'On narrow windows, open the panel from its toolbar button.'))}
      </SettingsSubsection>
      <SettingsSubsection title={tr('Визуальные эффекты', 'Visual effects')}>
      {toggle('glow', tr('Использовать цвет обложки', 'Use artwork colors'))}
      <SettingRange label={tr('Интенсивность свечения', 'Artwork glow intensity')} value={settings.glowIntensity}
        initial={defaults.glowIntensity} min={0} max={100} disabled={!settings.glow} en={settings.language === 'en'}
        change={glowIntensity => change({ glowIntensity })} />
      </SettingsSubsection>
    </Group>
    <Group id="motion" title={title('motion')}><MotionSettings /></Group>
    <Group id="effects" title={title('effects')}>{category === 'effects' && <EffectsSettings />}</Group>
    <Group id="fullscreen" title={title('fullscreen')}>
      <LayoutLibrary openEditor={() => {
        const write = fullscreenWrite.current
        if (write) void write.then(openLayout, () => {})
        else openLayout()
      }} />
      <section className="settings-fullscreen" aria-labelledby="settings-fullscreen-heading">
        <h3 id="settings-fullscreen-heading">{tr('Оформление и размеры', 'Layout and sizing')}</h3>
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
    <Group id="local" title={title('local')}>
      <div className="toolbar">
        <button className="button" type="button" disabled={busy || settings.disabledProviders.includes('local')} onClick={() => { void importBatch(true) }}>
          <FolderOpen size={15} />{tr('Добавить папки', 'Add folders')}
        </button>
      </div>
      <ImportFolders disabled={settings.disabledProviders.includes('local')} />
      <LocalTrackRemoval remove={removeTrack} />
      {toggle('autoScan', tr('Автоматически обнаруживать новые файлы', 'Automatically discover new files'),
        tr('Проверяет сохранённые папки, пока Lumen работает.', 'Checks saved folders while Lumen is running.'))}
      <button className="button" type="button" disabled={pending} onClick={() => { void operation(async () => {
        const count = await window.lumen.clearArtwork()
        setNotice(tr(`Удалено неиспользуемых обложек: ${count}.`, `Unused covers removed: ${count}.`))
      }) }}>{tr('Очистить кэш обложек', 'Clear artwork cache')}</button>
    </Group>
    <Group id="providers" title={title('providers')}>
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
            <input type="checkbox" role="switch" aria-label={tr('Включить', 'Enable') + ' ' + name} checked={enabled} disabled={pending}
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
    <Group id="overlay" title={title('overlay')}><OverlaySettings active={category === 'overlay'} /></Group>
    <Group id="metadata" title={title('metadata')}>{category === 'metadata' && <MetadataSettings />}</Group>
    <Group id="lyrics" title={title('lyrics')}>{category === 'lyrics' && <LyricsSettings />}</Group>
    <Group id="shortcuts" title={title('shortcuts')}>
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
    <Group id="statistics" title={title('statistics')}>
      <Row label={tr('Записывать историю прослушиваний', 'Record listening history')}
        hint={tr('Также включает сбор персональной статистики.', 'Also enables personal statistics collection.')}>
        <input type="checkbox" role="switch" checked={library.historyEnabled} onChange={event => {
          void update({ kind: 'historyEnabled', value: event.currentTarget.checked })
        }} />
      </Row>
      <button className="button" type="button" disabled={!library.history.length} onClick={() => {
        if (window.confirm(tr('Очистить историю прослушиваний?', 'Clear listening history?'))) void update({ kind: 'clearHistory' })
      }}>{tr('Очистить историю', 'Clear history')}</button>
      <button className="button" type="button" disabled={pending || !status} onClick={() => {
        if (!window.confirm(tr('Вся накопленная статистика прослушиваний будет удалена без возможности восстановления. История, любимые треки, плейлисты и настройки сохранятся. Сбросить статистику?',
          'All accumulated listening statistics will be permanently deleted. Your history, favorites, playlists, and settings will be kept. Reset statistics?'))) return
        void operation(async () => {
          await resetListeningStatistics()
          setNotice(tr('Статистика прослушиваний сброшена.', 'Listening statistics reset.'))
        })
      }}>{tr('Сбросить статистику', 'Reset statistics')}</button>
    </Group>
    <Group id="wave" title={title('wave')}>
      <p className="settings-note">{tr('Настройте настроение, источники и баланс музыкальной подборки.', 'Choose the mood, sources, and balance of the mix.')}</p>
      <WaveSettings embedded active={category === 'wave'} />
      <button className="button" type="button" disabled={pending || !status} onClick={() => {
        if (!window.confirm(tr('Сбросить профиль и реакции Lumen Wave?', 'Reset your Lumen Wave profile and reactions?'))) return
        void operation(async () => {
          await window.lumen.resetWaveProfile()
          setNotice(tr('Профиль Lumen Wave сброшен.', 'Lumen Wave profile reset.'))
        })
      }}>{tr('Сбросить профиль Wave', 'Reset Wave profile')}</button>
    </Group>
    <Group id="zapret" title="Zapret">{category === 'zapret' && <ZapretPage back={() => navigate('general')} />}</Group>
    <Group id="data" title={title('data')}>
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
    </SettingsCategory.Provider>
    </div>
  </div>
}
