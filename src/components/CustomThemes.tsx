import { motion } from '../renderer/MotionController'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Check, Copy, Download, Pencil, Plus, Trash2, Upload, X } from 'lucide-react'
import { uploadThemeImage } from '../renderer/themeImage'
import { changeCustomThemes, previewCustomTheme, usePreferences } from '../store/preferences'
import { WaveVisual } from './WaveCard'
import { ThemeRegistry } from '../themes/ThemeRegistry'
import { customColorKeys, defaultInterfaceColors, defaultThemePhoto, interfaceColorRanges, themeColor,
  themeImageUrl, themePhotoEffects, themePhotoFills, themePhotoRanges, type CustomColorKey, type CustomTheme, type CustomThemeDraft,
  type InterfaceColorControl, type InterfaceColors, type ThemeImage, type ThemePhotoControl } from '../types/customTheme'
import { IconButton } from './ui'
import { SettingRange, SettingsSubsection } from './SettingsControls'

type Translate = (ru: string, en: string) => string
const ranges: Record<ThemePhotoControl, [string, string, string]> = {
  blur: ['Размытие фона', 'Background blur', ' px'],
  darken: ['Затемнение фона', 'Background darkening', '%'],
  transparency: ['Прозрачность фонового изображения', 'Background image transparency', '%'],
  panels: ['Прозрачность панелей', 'Panel transparency', '%'],
  saturation: ['Насыщенность изображения', 'Image saturation', '%'],
  scale: ['Масштаб изображения', 'Image scale', '%'],
  x: ['Положение по горизонтали', 'Horizontal position', '%'],
  y: ['Положение по вертикали', 'Vertical position', '%'],
  brightness: ['Яркость изображения', 'Image brightness', '%'],
}
const photoEffectNames: Record<typeof themePhotoEffects[number], [string, string]> = {
  flipX: ['Отражение по горизонтали', 'Flip horizontally'],
  flipY: ['Отражение по вертикали', 'Flip vertically'],
  invert: ['Инверсия цветов', 'Invert colors'],
}

const colorNames: Record<CustomColorKey, [string, string]> = {
  bg: ['Основной фон', 'Main background'], panel: ['Боковые панели', 'Side panels'],
  titlebar: ['Верхняя панель окна', 'Window title bar'], player: ['Нижний плеер', 'Bottom player'],
  card: ['Карточки', 'Cards'], input: ['Поля ввода', 'Input fields'], menu: ['Контекстные меню', 'Context menus'],
  dialog: ['Модальные окна', 'Dialogs'], text: ['Основной текст', 'Primary text'], muted: ['Вторичный текст', 'Secondary text'],
  icon: ['Иконки', 'Icons'], accent: ['Акцент', 'Accent'], selected: ['Выделение', 'Selection'],
  hover: ['Наведение', 'Hover'], line: ['Границы', 'Borders'],
}
const colorAdjustments: Record<InterfaceColorControl, [string, string, string]> = {
  brightness: ['Яркость интерфейса', 'Interface brightness', '%'],
  saturation: ['Насыщенность интерфейса', 'Interface saturation', '%'],
  hue: ['Цветовой оттенок интерфейса', 'Interface hue', '°'],
}

function ColorInput({ label, value, change }: { label: string; value: string; change: (color: string) => void }) {
  const [hex, setHex] = useState<string | null>(null)
  return <div className="settings-row custom-color-row">
    <strong>{label}</strong>
    <div>
      <input type="color" aria-label={label} value={value}
        onChange={event => { setHex(null); change(event.currentTarget.value) }} />
      <input type="text" className="select" aria-label={label + ' · HEX'} maxLength={7} spellCheck={false}
        value={hex ?? value} aria-invalid={hex !== null && !themeColor.test('#' + hex.replace(/^#/, ''))}
        onBlur={() => setHex(null)} onChange={event => {
          const next = event.currentTarget.value
          const color = '#' + next.replace(/^#/, '')
          setHex(next)
          if (themeColor.test(color)) change(color.toLowerCase())
        }} />
    </div>
  </div>
}

function InterfaceColorEditor({ preview, colors, tr, change }: {
  preview: CustomTheme; colors: InterfaceColors; tr: Translate; change: (colors: InterfaceColors) => void
}) {
  const base = ThemeRegistry.photoDefinition({ ...preview, colors: defaultInterfaceColors, accent: null }).tokens
  return <fieldset className="custom-interface-colors">
    <legend>{tr('Цвета интерфейса', 'Interface colors')}</legend>
    <label className="settings-row">
      <strong>{tr('Режим палитры', 'Palette mode')}</strong>
      <select className="select" value={colors.mode} onChange={event => change({
        ...colors, mode: event.currentTarget.value === 'manual' ? 'manual' : 'automatic',
      })}>
        <option value="automatic">{tr('Автоматический', 'Automatic')}</option>
        <option value="manual">{tr('Ручной', 'Manual')}</option>
      </select>
    </label>
    {(Object.keys(colorAdjustments) as InterfaceColorControl[]).map(key => {
      const [ru, en, unit] = colorAdjustments[key]
      const [min, max] = interfaceColorRanges[key]
      return <SettingRange key={key} label={tr(ru, en)} min={min} max={max} value={colors[key]} unit={unit}
        en={tr('ru', 'en') === 'en'} initial={defaultInterfaceColors[key]} change={value => change({ ...colors, [key]: value })} />
    })}
    {colors.mode === 'manual' && <div className="custom-color-grid">
      {customColorKeys.map(key => <ColorInput key={key} label={tr(...colorNames[key])} value={colors.values[key] ?? base[key]}
        change={color => change({ ...colors, values: { ...colors.values, [key]: color } })} />)}
    </div>}
    <button className="button" type="button" onClick={() => change(defaultInterfaceColors)}>
      {tr('Восстановить цвета из изображения', 'Restore colors from image')}
    </button>
  </fieldset>
}

function ThemeEditor({ theme, tr, close, target }: {
  theme: CustomTheme | null; tr: Translate; close: () => void; target?: string | undefined
}) {
  const [draft, setDraft] = useState<CustomThemeDraft>(() => ({
    name: theme?.name ?? '', imageHash: theme?.imageHash ?? '', accent: null,
    photo: theme?.photo ?? defaultThemePhoto,
    colors: theme?.colors ?? (theme?.accent ? {
      ...defaultInterfaceColors, mode: 'manual', values: { accent: ThemeRegistry.get(theme.id).tokens.accent },
    } : defaultInterfaceColors),
  }))
  const [image, setImage] = useState<(Pick<ThemeImage, 'hash' | 'dominant'> & Pick<CustomTheme, 'lightness' | 'inverted'>) | null>(() => theme
    ? { hash: theme.imageHash, dominant: theme.dominant, ...(theme.lightness === undefined ? {} : { lightness: theme.lightness }),
      ...(theme.inverted ? { inverted: theme.inverted } : {}) } : null)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const dismiss = () => {
    previewCustomTheme(null)
    motion.closeDialog(dialog.current, close)
  }
  const heading = useId()
  const original = useRef(JSON.stringify(draft))
  const [confirmClose, setConfirmClose] = useState(false)
  const pending = useRef(false)
  const preview = image ? { ...draft, id: theme?.id ?? 'custom-preview', dominant: image.dominant,
    ...(image.lightness === undefined ? {} : { lightness: image.lightness }),
    ...(image.inverted ? { inverted: image.inverted } : {}) } : null

  useLayoutEffect(() => {
    const node = dialog.current!
    const trigger = document.activeElement
    node.showModal()
    if (target) {
      const section = [...node.querySelectorAll('summary')].find(item => item.textContent === target)
        ?? node.querySelector('summary')
      section?.classList.add('settings-match')
      section?.focus({ preventScroll: true })
      section?.scrollIntoView({ block: 'center', behavior: 'instant' })
    }
    return () => {
      const restoreFocus = node.open
      node.close()
      previewCustomTheme(null)
      if (restoreFocus && trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [target])
  useLayoutEffect(() => { previewCustomTheme(preview) }, [draft, image, theme])

  async function pick(file: File | undefined) {
    if (!file || pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const next = await uploadThemeImage(file)
      setImage(next)
      setDraft(previous => ({ ...previous, imageHash: next.hash }))
    } catch { setError(tr('Не удалось прочитать изображение. Выберите PNG, JPG, JPEG или WebP до 20 МБ.',
      'Could not load the image. Choose a PNG, JPG, JPEG or WebP under 20 MB.')) }
    finally { pending.current = false; setBusy(false) }
  }

  async function save() {
    if (pending.current || !image || !draft.name.trim()) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await changeCustomThemes(() => window.lumen.saveCustomTheme(theme?.id ?? null, draft))
      dismiss()
    } catch { setError(tr('Не удалось сохранить тему.', 'Could not save the theme.')) }
    finally { pending.current = false; setBusy(false) }
  }

  function photoOption<K extends keyof CustomThemeDraft['photo']>(key: K, value: CustomThemeDraft['photo'][K]) {
    setDraft(previous => ({ ...previous, photo: { ...previous.photo, [key]: value } }))
  }

  function requestClose() {
    if (pending.current) return
    if (JSON.stringify(draft) !== original.current) setConfirmClose(true)
    else dismiss()
  }
  const range = (key: ThemePhotoControl) => {
    const [ru, en, unit] = ranges[key]
    const [min, max, initial] = themePhotoRanges[key]
    return <SettingRange key={key} label={tr(ru, en)} min={min} max={max} value={draft.photo[key]} unit={unit}
      initial={initial} en={tr('ru', 'en') === 'en'} change={value => photoOption(key, value)} />
  }
  const effect = (key: typeof themePhotoEffects[number]) => <label className="settings-row" key={key}>
    <strong>{tr(...photoEffectNames[key])}</strong>
    <input type="checkbox" role="switch" checked={draft.photo[key]} aria-label={tr(...photoEffectNames[key])}
      onChange={event => photoOption(key, event.currentTarget.checked)} />
  </label>
  return <dialog ref={dialog} className="theme-editor-dialog" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); if (confirmClose) setConfirmClose(false); else requestClose() }}>
    <form className="custom-theme-editor" onSubmit={event => { event.preventDefault(); if (!confirmClose) void save() }}>
    <header><h2 id={heading}>{tr(theme ? 'Редактировать тему' : 'Создать свою тему', theme ? 'Edit theme' : 'Create your own theme')}</h2>
      <IconButton icon={X} label={tr('Закрыть', 'Close')} onClick={requestClose} disabled={busy} /></header>
    <div className="theme-editor-body">
      <section className="theme-editor-preview" aria-label={tr('Живой предпросмотр', 'Live preview')}>
        <h3>{tr('Живой предпросмотр', 'Live preview')}</h3>
        <div className="theme-preview-app">
          <div className="theme-wallpaper" aria-hidden="true"><div className="theme-wallpaper-image" /></div>
          <div className="theme-preview-title">Lumen <span>{tr('Поиск', 'Search')}</span></div>
          <div className="theme-preview-middle"><div className="theme-preview-nav">
            <strong>{tr('Главная', 'Home')}</strong><span>{tr('Любимые треки', 'Favorites')}</span><span>{tr('Плейлисты', 'Playlists')}</span>
          </div><div className="theme-preview-content">
            <div className="wave-theme-sample"><WaveVisual /><strong>Lumen Wave</strong></div>
            <div className="theme-preview-list"><span /><span /><span /></div>
          </div></div>
          <div className="theme-preview-player"><span>{tr('Плеер', 'Player')}</span><i aria-hidden="true">▶</i><span /></div>
        </div>
      </section>
      <div className="theme-editor-fields">
    <label className="settings-row">
      <strong>{tr('Название темы', 'Theme name')}</strong>
      <input className="select" autoFocus maxLength={80} required value={draft.name} disabled={busy}
        onChange={event => setDraft({ ...draft, name: event.currentTarget.value })} />
    </label>
    <SettingsSubsection title={tr('Фоновое изображение', 'Background image')}>
    <div className="custom-theme-drop" data-dragging={dragging}
      onDragOver={event => { event.preventDefault(); if (!busy) setDragging(true) }}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false)
      }}
      onDrop={event => { event.preventDefault(); setDragging(false); void pick(event.dataTransfer.files[0]) }}>
      {image && <img src={themeImageUrl(image.hash, true)} alt="" />}
      <div>
        <input ref={input} type="file" accept=".png,.jpg,.jpeg,.webp" hidden onChange={event => {
          void pick(event.currentTarget.files?.[0])
          event.currentTarget.value = ''
        }} />
        <button type="button" className="button" disabled={busy} onClick={() => input.current?.click()}>
          <Upload size={15} aria-hidden="true" />
          {image ? tr('Заменить изображение', 'Replace image') : tr('Выбрать изображение', 'Choose image')}
        </button>
        <small>{tr('Или перетащите сюда PNG, JPG, JPEG или WebP', 'Or drop a PNG, JPG, JPEG or WebP here')}</small>
      </div>
    </div>
    </SettingsSubsection>
    {image && <fieldset className="custom-theme-controls" disabled={busy}>
      <SettingsSubsection title={tr('Прозрачность и визуальные эффекты', 'Transparency and effects')}>
      <label className="settings-row">
        <strong>{tr('Использовать фотографию на фоне', 'Use photo as background')}</strong>
        <input type="checkbox" role="switch" checked={draft.photo.enabled} onChange={event => photoOption('enabled', event.currentTarget.checked)} />
      </label>
      {(['blur', 'darken', 'transparency', 'panels'] as const).map(range)}
      </SettingsSubsection>
      <SettingsSubsection title={tr('Цветокоррекция', 'Color correction')}>
        {(['brightness', 'saturation'] as const).map(range)}{effect('invert')}
      </SettingsSubsection>
      <SettingsSubsection title={tr('Размер и расположение', 'Size and placement')}>
      {(['scale', 'x', 'y'] as const).map(range)}{effect('flipX')}{effect('flipY')}
      <label className="settings-row">
        <strong>{tr('Режим заполнения фона', 'Background fit')}</strong>
        <select className="select" aria-label={tr('Режим заполнения фона', 'Background fit')} value={draft.photo.fill}
          onChange={event => {
            const fill = themePhotoFills.find(fill => fill === event.currentTarget.value)
            if (fill) photoOption('fill', fill)
          }}>
          <option value="cover">{tr('Заполнить', 'Fill')}</option>
          <option value="contain">{tr('Вписать', 'Fit')}</option>
          <option value="stretch">{tr('Растянуть', 'Stretch')}</option>
        </select>
      </label>
      </SettingsSubsection>
      <SettingsSubsection title={tr('Цвета интерфейса', 'Interface colors')}>
      {preview && <InterfaceColorEditor preview={preview} colors={draft.colors ?? defaultInterfaceColors} tr={tr}
        change={colors => setDraft(previous => ({ ...previous, colors }))} />}
      </SettingsSubsection>
    </fieldset>}
    {error && <p role="alert" className="playlist-import-error">{error}</p>}
    </div>
    </div>
    {confirmClose && <div role="alert" className="theme-editor-confirm">
      <strong>{tr('Закрыть редактор без сохранения?', 'Close the editor without saving?')}</strong>
      <div className="toolbar">
        <button className="button" type="button" onClick={() => setConfirmClose(false)}>{tr('Продолжить редактирование', 'Keep editing')}</button>
        <button className="button primary" type="button" onClick={dismiss}>{tr('Закрыть без сохранения', 'Discard changes')}</button>
      </div>
    </div>}
    <footer className="toolbar theme-editor-footer">
      <button className="button primary" type="submit" disabled={!image || !draft.name.trim() || busy}>{tr('Сохранить тему', 'Save theme')}</button>
      <button className="button" type="button" disabled={busy} onClick={requestClose}>{tr('Отмена', 'Cancel')}</button>
      <button className="button" type="button" disabled={busy || !image}
        onClick={() => setDraft({ ...draft, colors: defaultInterfaceColors, photo: defaultThemePhoto })}>{tr('Сбросить параметры', 'Reset settings')}</button>
    </footer>
  </form></dialog>
}

export function CustomThemes({ tr }: { tr: Translate }) {
  const themes = usePreferences(state => state.customThemes)
  const selected = usePreferences(state => state.theme)
  const save = usePreferences(state => state.save)
  const [editor, setEditor] = useState<{ theme: CustomTheme | null; target?: string; revision: number }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useLayoutEffect(() => {
    const open = (event: Event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== 'string') return
      const target = event.detail
      setEditor(previous => ({
        theme: themes.find(theme => theme.id === selected) ?? themes[0] ?? null, target, revision: (previous?.revision ?? 0) + 1,
      }))
    }
    window.addEventListener('lumen-theme-editor', open)
    return () => window.removeEventListener('lumen-theme-editor', open)
  }, [themes, selected])

  async function change(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await action() }
    catch { setError(tr('Не удалось выполнить действие с темой.', 'Could not update the theme.')) }
    finally { setBusy(false) }
  }

  return <section className="custom-themes" aria-labelledby="custom-themes-heading">
    <div className="section-heading">
      <h3 id="custom-themes-heading">{tr('Мои темы', 'My themes')}</h3>
      <button type="button" className="button" disabled={busy} onClick={() => {
        void change(async () => { const result = await window.lumen.importCustomTheme(); if (result) await changeCustomThemes(async () => result) })
      }}>
        <Upload size={15} aria-hidden="true" />{tr('Импорт темы', 'Import theme')}
      </button>
    </div>
    {editor && <ThemeEditor key={editor.revision} theme={editor.theme} tr={tr} target={editor.target}
      close={() => setEditor(current => current === editor ? undefined : current)} />}
      <div className="theme-options">
        {themes.map(theme => {
          const { tokens } = ThemeRegistry.get(theme.id)
          return <div key={theme.id} className="theme-card custom-theme-card">
            <button type="button" className="custom-theme-select" aria-pressed={selected === theme.id} disabled={busy}
              onClick={() => {
                setError('')
                void save({ theme: theme.id }).catch(() => setError(tr('Не удалось выполнить действие с темой.', 'Could not update the theme.')))
              }}>
              <img src={themeImageUrl(theme.imageHash, true)} alt="" loading="lazy" />
              <span className="theme-card-name">{theme.name}{selected === theme.id && <Check size={14} aria-hidden="true" />}</span>
              <span className="theme-swatches" aria-hidden="true">
                {[tokens.bg, tokens.panel, tokens.hover, tokens.accent, tokens.text].map((color, i) =>
                  <i key={i} style={{ backgroundColor: color }} />)}
              </span>
            </button>
            <div className="custom-theme-actions">
              <IconButton icon={Pencil} label={tr('Редактировать или переименовать', 'Edit or rename') + ' · ' + theme.name}
                disabled={busy} onClick={() => setEditor(previous => ({ theme, revision: (previous?.revision ?? 0) + 1 }))} />
              <IconButton icon={Copy} label={tr('Дублировать', 'Duplicate') + ' · ' + theme.name} disabled={busy} onClick={() => {
                const suffix = tr(' (копия)', ' (copy)')
                void change(() => changeCustomThemes(() => window.lumen.duplicateCustomTheme(theme.id,
                  theme.name.slice(0, 80 - suffix.length) + suffix)))
              }} />
              <IconButton icon={Download} label={tr('Экспорт темы', 'Export theme') + ' · ' + theme.name}
                disabled={busy} onClick={() => { void change(async () => { await window.lumen.exportCustomTheme(theme.id) }) }} />
              <IconButton icon={Trash2} label={tr('Удалить', 'Delete') + ' · ' + theme.name} disabled={busy} onClick={() => {
                if (!window.confirm(tr(`Удалить тему «${theme.name}»?`, `Delete “${theme.name}”?`))) return
                void change(() => changeCustomThemes(() => window.lumen.deleteCustomTheme(theme.id)))
              }} />
            </div>
          </div>
        })}
        <button type="button" className="theme-card custom-theme-create" disabled={busy}
          onClick={() => setEditor(previous => ({ theme: null, revision: (previous?.revision ?? 0) + 1 }))}>
          <Plus size={20} aria-hidden="true" />{tr('Создать свою тему', 'Create your own theme')}
        </button>
      </div>
    {error && <p role="alert" className="playlist-import-error">{error}</p>}
  </section>
}
