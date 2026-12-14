import { type CSSProperties, useId, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Layers, Wind, RotateCcw, Flower2, Minus, ChevronLeft, ChevronRight, Download, Plus, Upload, X } from 'lucide-react'
import { changeEffects, flushEffects, usePreferences } from '../store/preferences'
import { useCurrentTrack } from '../store/usePlayback'
import { atmospheric, builtins, defaultEffect, emptyMix, kinds, layerMap, palettes, parameters, ranges, season,
  type Effect, type Kind, type Mix, type Parameter, type Preset } from '../types/effects'
import { colors } from '../renderer/effects/paint'
import { Field } from '../renderer/effects/field'
import { locale } from '../renderer/language'
import { motion } from '../renderer/MotionController'
import { EffectsCanvas } from './EffectsCanvas'

const tr = (ru: string, en: string) => locale() === 'en' ? en : ru
const notes: Record<Kind, [string, string]> = {
  Snowfall: ['Снег на разной глубине', 'Layers of drifting snow'],
  Sakura: ['Лепестки на ветру', 'Petals in the breeze'],
  Rain: ['Косые струи дождя', 'Slanting showers'],
  Stardust: ['Дрейф космической пыли', 'Drifting cosmic dust'],
  Fireflies: ['Живые огоньки в сумерках', 'Soft lights at dusk'],
  Autumn: ['Кружение кленовых листьев', 'Tumbling maple leaves'],
  Embers: ['Искры над костром', 'Rising sparks'],
  Aurora: ['Волны северного сияния', 'Northern light ribbons'],
  Bubbles: ['Воздушные переливы', 'Iridescent bubbles'],
  Fog: ['Лёгкая дымка', 'Slow rolling mist'],
  Stars: ['Мерцание ночного неба', 'Twinkling night sky'],
}
const labels: Record<Parameter, [string, string]> = {
  count: ['Количество', 'Count'], speed: ['Скорость', 'Speed'], size: ['Размер', 'Size'],
  spread: ['Разброс размеров', 'Size variation'], opacity: ['Непрозрачность', 'Opacity'],
  glow: ['Свечение', 'Glow'], blur: ['Размытие', 'Blur'], wind: ['Сила ветра', 'Wind'],
  direction: ['Направление', 'Direction'], rotation: ['Вращение', 'Rotation'], turbulence: ['Турбулентность', 'Turbulence'],
}
const modes = [['Оригинал', 'Original'], ['Акцент темы', 'Theme accent'], ['Обложка трека', 'Track artwork'],
  ['Свой цвет', 'Custom color'], ['Палитра', 'Multiple colors']] as const

function Still({ kind }: { kind: Kind }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    ctx.scale(2, 2)
    const field = new Field()
    const mix = { ...emptyMix, layers: { ...emptyMix.layers, [kind]: { ...defaultEffect(kind),
      size: kind === 'Fog' ? 34 : 125, opacity: atmospheric(kind) ? 75 : 100 } } }
    field.render(ctx, 210, 80, 0, mix, [kind], [atmospheric(kind) ? 4 : Math.ceil(defaultEffect(kind).count * .36)],
      1, { accent: '', artwork: '', track: 0, energy: 0 }, undefined, true)
    field.clear()
    ctx.resetTransform()
  }, [kind])
  return <canvas aria-hidden="true" ref={ref} width={420} height={160} />
}

function Slider({ name, value, limits, change, suffix = '' }: {
  name: string; value: number; limits: readonly [number, number]; change: (n: number) => void; suffix?: string
}) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const [min, max] = limits
  const fill = (value - min) / (max - min)
  const text = (value > 0 && min < 0 ? '+' : '') + value
  const clamp = (n: number) => Math.min(max, Math.max(min, n))
  function commit() {
    if (draft && /^[+-]?\d+$/.test(draft)) {
      const next = clamp(Number(draft))
      if (next !== value) change(next)
    }
    setDraft(null)
    flushEffects()
  }
  return <div className="fx-range">
    <label htmlFor={id}>{name}</label>
    <input type="range" id={id} min={min} max={max} value={value} aria-label={name}
      style={{ '--fx-fill': fill } as CSSProperties} data-centered={min < 0 || undefined}
      onChange={event => change(event.currentTarget.valueAsNumber)} onPointerUp={flushEffects} onBlur={flushEffects} />
    <input className="fx-number" type="text" inputMode={min < 0 ? 'text' : 'numeric'}
      aria-label={tr('Точное значение: ', 'Exact value: ') + name} title={min + ' … ' + max + suffix}
      value={draft ?? text + suffix} maxLength={6}
      onFocus={event => { setDraft(String(value)); const field = event.currentTarget; requestAnimationFrame(() => { if (document.activeElement === field) field.select() }) }}
      onChange={event => {
        const next = event.target.value.trim().replace(/[°%]$/, '')
        if (/^[+-]?\d*$/.test(next)) setDraft(next)
      }}
      onBlur={commit} onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
        if (event.key === 'Escape') { setDraft(String(value)); event.currentTarget.select() }
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault()
          const n = draft && Number.isFinite(Number(draft)) ? Number(draft) : value
          setDraft(String(clamp(n + (event.key === 'ArrowUp' ? 1 : -1))))
        }
      }} />
  </div>
}

const sections: { title: [string, string]; icon: typeof Wind; keys: Parameter[] }[] = [
  { title: ['Внешний вид', 'Appearance'], icon: Layers, keys: ['count', 'size', 'spread', 'opacity', 'glow', 'blur'] },
  { title: ['Движение', 'Motion'], icon: Wind, keys: ['speed', 'wind', 'direction', 'rotation', 'turbulence'] },
]

const switches = [
  ['cursor', 'Движение за курсором', 'Follow cursor motion'],
  ['repel', 'Отталкивание от курсора', 'Repel from cursor'],
  ['recolor', 'Менять оттенок при смене трека', 'Shift hue with each track'],
  ['music', 'Реакция на музыку', 'React to music'],
  ['seasons', 'По времени года', 'Follow the seasons'],
] as const

function Artwork({ tile }: { tile: number }) {
  return <span aria-hidden="true" className="fx-art" style={{ backgroundPosition: (tile % 4 * 100 / 3) + '% ' + (Math.floor(tile / 4) * 100 / 3) + '%' }} />
}

export function EffectsSettings() {
  const settings = usePreferences(s => s.effects)
  const mode = usePreferences(s => s.motion.mode)
  const fps = usePreferences(s => s.motion.fps)
  const theme = usePreferences(s => s.theme)
  const custom = usePreferences(s => s.customThemes.find(t => t.id === theme))
  const save = usePreferences(s => s.save)
  const followSystem = usePreferences(s => s.motion.followSystem)
  const reduced = useSyncExternalStore(motion.subscribeSystemMotion, motion.systemReducesMotion)
  const track = useCurrentTrack()
  const { mix, presets, links } = settings
  const [picked, setPicked] = useState<Kind | null>(null)
  const [name, setName] = useState('')
  const [index, setIndex] = useState(-1)
  const [message, setMessage] = useState('')
  const [hover, setHover] = useState<Kind | null>(null)
  const strip = useRef<HTMLDivElement>(null)
  const top = useRef<HTMLDivElement>(null)
  const library = useRef<HTMLElement>(null)
  const now = season(new Date().getMonth())
  const enabled = (k: Kind) => mix.seasons ? k === now : mix.layers[k].enabled
  const active = kinds.filter(enabled)
  const selected = presets[index]
  const unavailable = (followSystem && reduced) || mode === 'off'
  const light = mode === 'performance'
  useEffect(() => {
    const failed = () => setMessage(tr('Не удалось сохранить эффекты', 'Could not save effects'))
    window.addEventListener('lumen-effects-error', failed)
    return () => { window.removeEventListener('lumen-effects-error', failed); flushEffects() }
  }, [])

  function apply(patch: Partial<Mix>, continuous = false) {
    changeEffects({ ...settings, mix: { ...mix, ...patch } }, continuous)
  }
  function update(kind: Kind, patch: Partial<Effect>, continuous = false) {
    apply({ layers: { ...mix.layers, [kind]: { ...mix.layers[kind], ...patch, enabled: mix.layers[kind].enabled } } }, continuous)
  }
  function toggle(kind: Kind) {
    const layers = mix.seasons ? layerMap(k => ({ ...mix.layers[k], enabled: enabled(k) })) : { ...mix.layers }
    layers[kind] = { ...layers[kind], enabled: !enabled(kind) }
    apply({ layers, seasons: false })
  }
  function disable() {
    apply({ seasons: false, layers: layerMap(k => ({ ...mix.layers[k], enabled: false })) })
    setPicked(null)
  }
  function jumpToPresets() {
    const scroller = top.current?.closest('.settings-content')
    if (!library.current || !scroller) return
    const preview = top.current?.querySelector('.fx-stage')?.clientHeight ?? 0
    scroller.scrollTop += library.current.getBoundingClientRect().top - scroller.getBoundingClientRect().top - preview
  }
  const shortcuts = <button className="button" onClick={jumpToPresets}>{tr('Пресеты', 'Presets')}</button>
  function select(kind: Kind | null) {
    setHover(null)
    setPicked(kind)
    const scroller = top.current?.closest('.settings-content')
    if (scroller) scroller.scrollTop = 0
  }
  function choose(preset: Preset, i = -1) {
    setName(preset.name); setIndex(i); setPicked(null); setMessage('')
    changeEffects({ ...settings, mix: preset.mix })
  }
  function add(preset: Preset) {
    if (presets.length >= 50) { setMessage(tr('Можно хранить до 50 пресетов', 'Limit of 50 presets reached')); return }
    changeEffects({ ...settings, presets: [...presets, preset], mix: preset.mix })
    setIndex(presets.length); setName(preset.name); setMessage('')
  }
  async function transfer(load: boolean) {
    try {
      setMessage('')
      if (load) {
        const preset = await window.lumen.importEffects()
        if (preset) { add(preset); setPicked(null) }
      } else if (await window.lumen.exportEffects({ name: name.trim() || 'Lumen Effects', mix })) {
        setMessage(tr('Пресет экспортирован', 'Preset exported'))
      }
    } catch { setMessage(tr('Не удалось обработать файл Lumen Effects', 'Could not process Lumen Effects file')) }
  }
  function link() {
    const next = { ...links }
    if (next[theme]) delete next[theme]
    else next[theme] = mix
    changeEffects({ ...settings, links: next })
  }
  const off = <button type="button" className="button" onClick={disable} disabled={!active.length && !picked} data-fx-off>
    <X size={14} />{tr('Отключить всё', 'Turn all off')}</button>
  function editor(k: Kind) {
    const e = mix.layers[k]
    const patch = (change: Partial<Effect>, continuous = false) => update(k, change, continuous)
    const available = parameters(k).filter(key => !light || key !== 'blur' && key !== 'glow')
    return <>
      <div className="fx-tools fx-editor-head">
        <button className="button" onClick={() => select(null)}><ChevronLeft size={15} />Lumen Effects</button>
        <strong>{k}{k === 'Sakura' && <Flower2 size={21} />}</strong>
        <label className="settings-row">{tr('Включён', 'Enabled')}<input type="checkbox" role="switch" checked={enabled(k)} onChange={() => toggle(k)} /></label>
      </div>
      <div className="fx-stage">
        {unavailable || light && atmospheric(k) ? <Still kind={k} /> : <EffectsCanvas preview={k} />}
        <small>{unavailable || light && atmospheric(k) ? tr('Статичное превью', 'Still preview') : tr('Предпросмотр', 'Preview')}</small>
      </div>
      <div className="fx-tools fx-color">
        <label>{tr('Цвет частиц', 'Particle color')} <select className="select" value={e.palette}
          onChange={event => patch({ palette: palettes[event.currentTarget.selectedIndex]! })}>
          {palettes.map((mode, i) => <option value={mode} key={mode}>{tr(modes[i]![0], modes[i]![1])}</option>)}
        </select></label>
        {e.palette === 'original' && colors[k].map(color => <span className="fx-swatch" key={color} title={color} style={{ backgroundColor: color }} />)}
        {(e.palette === 'single' || e.palette === 'multiple') && e.colors.slice(0, e.palette === 'single' ? 1 : 6).map((color, i) =>
          <input type="color" key={i} aria-label={tr('Цвет ', 'Color ') + (i + 1)} value={color}
            onChange={event => patch({ colors: e.colors.map((c, j) => i === j ? event.currentTarget.value : c) }, true)} />)}
        {e.palette === 'multiple' && <>
          <button className="button" disabled={e.colors.length >= 6} onClick={() => patch({ colors: [...e.colors, '#ffe6ad'] })}>+</button>
          <button className="button" disabled={e.colors.length <= 2} onClick={() => patch({ colors: e.colors.slice(0, -1) })}>−</button>
        </>}
      </div>
      {sections.map(({ title, icon: Icon, keys }) => <section key={title[1]} className="fx-group">
        <h3><Icon size={17} />{tr(...title)}</h3>
        <div className="fx-ranges">{keys.filter(key => available.includes(key)).map(key =>
          <Slider key={key} name={tr(...labels[key])} value={e[key]} limits={key === 'count' && atmospheric(k) ? [1, 16] : ranges[key]}
            suffix={key === 'direction' ? '°' : key === 'count' ? '' : '%'} change={n => patch({ [key]: n }, true)} />)}</div>
      </section>)}
      <button className="button fx-reset" onClick={() => patch(defaultEffect(k))}><RotateCcw size={15} />{tr('Сбросить параметры', 'Reset effect')}</button>
      <div className="fx-tools">{shortcuts}{off}</div>
    </>
  }

  const banners = <div className="fx-banners">
    <div className="fx-tools"><h3>{tr('Пресеты', 'Presets')}</h3>
      {([-1, 1] as const).map(dir => <button key={dir} className="button" type="button"
        aria-label={dir < 0 ? tr('Назад', 'Previous') : tr('Вперёд', 'Next')} onClick={() => {
          const row = strip.current
          if (row) row.scrollBy({ left: dir * (row.clientWidth + 10), behavior: motion.allowsSmoothScroll() ? 'smooth' : 'instant' })
        }}>{dir < 0 ? <ChevronLeft size={15} /> : <ChevronRight size={15} />}</button>)}
    </div>
    <div ref={strip} className="fx-strip">{builtins.map((p, i) => <button key={p.name} className="fx-card" data-preset={p.name}
      onClick={() => choose(p)}><Artwork tile={[0, 1, 2, 3, 15, 9, 14][i]!} /><strong>{p.name}</strong></button>)}</div>
  </div>

  const palette = picked && mix.layers[picked].palette
  const tint = !picked || palette === 'accent' ? 'var(--accent)' :
    palette === 'single' || palette === 'multiple' ? mix.layers[picked].colors[0] : colors[picked][1] ?? colors[picked][0]
  return <div ref={top} className="fx-settings" style={{ '--fx-tint': tint } as CSSProperties}>
    {unavailable && <p role="status">{tr('Анимация остановлена настройками движения.', 'Animations paused by motion preferences.')}</p>}
    {light && <p>{tr('Performance · 30 FPS, без тумана, сияния, свечения и размытия.', 'Performance · 30 FPS, no fog, aurora, glow or blur.')}</p>}
    {picked ? editor(picked) : <>
      <div className="fx-tools fx-active"><h3>{tr('Активные эффекты', 'Active effects')} · {active.length}</h3>{off}</div>
      {!!active.length && <div className="fx-tools fx-chips">{active.map(k =>
        <button key={k} className="button" onClick={() => toggle(k)} aria-label={tr('Отключить ', 'Disable ') + k}>{k}<X size={13} /></button>)}</div>}
      {banners}
      <div className="fx-gallery">
      <h3>{tr('Эффекты', 'Effects')}</h3>
      <div className="fx-grid">
        {kinds.map((k, i) => <article key={k} data-active={enabled(k)}>
          <button className="fx-card" data-effect={k} title={tr(...notes[k])} onClick={() => select(k)}
            onPointerEnter={() => setHover(k)} onPointerLeave={() => setHover(null)}>
            <Artwork tile={i + 4} />
            {hover === k && !unavailable && !(light && atmospheric(k)) && motion.allows('cards') && <EffectsCanvas preview={k} />}
            <strong>{k}</strong>
          </button>
          <button className="fx-check" aria-label={k} aria-pressed={enabled(k)} onClick={() => toggle(k)}>
            {enabled(k) ? <Minus size={14} /> : <Plus size={14} />}
          </button>
        </article>)}
        <article data-active={!active.length}><button className="fx-card" data-effect="None" onClick={disable}>
          <span className="fx-none"><X size={18} /></span><strong>None</strong>
        </button></article>
      </div></div>
    </>}
    <div className="fx-panels">
    <section>
      <h3>{tr('Отображение', 'Display')}</h3>
      <label className="settings-row">{tr('Область', 'Display on')}
        <select className="select" value={mix.area} onChange={event => apply({ area: event.target.value as Mix['area'] })}>
          <option value="both">{tr('Везде', 'Everywhere')}</option><option value="main">{tr('Основной интерфейс', 'Main window')}</option>
          <option value="full">{tr('Полноэкранный плеер', 'Fullscreen player')}</option>
        </select></label>
      <label className="settings-row">{tr('Слой', 'Layer')}
        <select className="select" value={mix.layer} onChange={event => apply({ layer: event.target.value as Mix['layer'] })}>
          <option value="behind">{tr('За интерфейсом', 'Behind interface')}</option><option value="above">{tr('Поверх интерфейса', 'Above interface')}</option>
        </select></label>
      <div className="settings-row">{tr('Качество', 'Quality')}<span className="fx-quality">{mode}</span></div>
      {mode === 'custom' && <>
        <div className="fx-ranges">
          <Slider name={tr('Общий лимит частиц', 'Particle budget')} limits={[24, 600]} value={mix.budget} change={budget => apply({ budget }, true)} />
          <Slider name={tr('Качество', 'Quality')} limits={[50, 150]} value={mix.quality} suffix="%" change={quality => apply({ quality }, true)} />
        </div>
        <label className="settings-row">Lumen Motion · FPS<select className="select" value={fps}
          onChange={event => { void save({ motion: { ...usePreferences.getState().motion, fps: (['auto', 30, 60, 120] as const)[event.target.selectedIndex]! } }) }}>
          {['auto', 30, 60, 120].map(value => <option key={value}>{value}</option>)}
        </select></label>
      </>}
    </section>
    <section>
      <h3>{tr('Интерактивность', 'Interactivity')}</h3>
      {switches.map(([key, ru, en]) => <label className="settings-row" key={key}>
        <span>{tr(ru, en)}
          {key === 'music' && <small>{track?.providerId === 'local' ? tr('Только при доступе к аудиопотоку', 'Only with audio stream access') :
            tr('Нет локального аудиопотока', 'No local audio stream')}</small>}
          {key === 'seasons' && <small>{tr('Вместо ручного выбора', 'Overrides manual selection')} · {now}</small>}
        </span>
        <input type="checkbox" data-fx-option={key} checked={mix[key]} onChange={() => apply({ [key]: !mix[key] })} />
      </label>)}
      {custom && <div className="settings-row"><span>{tr('Привязать к теме', 'Link to theme')} · {custom.name}</span>
        {links[theme] && <button className="button" onClick={() => changeEffects({ ...settings, links: { ...links, [theme]: mix } })}>{tr('Обновить', 'Update')}</button>}
        <input type="checkbox" data-fx-link aria-label={custom.name} checked={!!links[theme]} onChange={link} /></div>}
    </section>
    </div>
    <section ref={library}>
      {picked && banners}
      <h3>{tr('Мои пресеты', 'My presets')}</h3>
      <div className="fx-tools">
        <select className="select" aria-label={tr('Мои пресеты', 'My presets')} value={index} onChange={event => {
          const i = Number(event.target.value)
          if (presets[i]) choose(presets[i], i)
          else { setName(''); setIndex(-1) }
        }}>
          <option value={-1}>{tr('Новый пресет', 'New preset')}</option>
          {presets.map((p, i) => <option value={i} key={i}>{p.name}</option>)}
        </select>
        <input className="select" placeholder={tr('Название', 'Name')} maxLength={60} value={name} onChange={event => setName(event.target.value)} />
        <button className="button primary" disabled={!name.trim()} onClick={() => {
          const preset = { name: name.trim(), mix }
          if (!selected) add(preset)
          else { changeEffects({ ...settings, presets: presets.map((p, i) => i === index ? preset : p) }); setMessage(tr('Сохранено', 'Saved')) }
        }}>{selected ? tr('Обновить', 'Update') : tr('Создать', 'Create')}</button>
      </div>
      <div className="fx-tools">
        {selected && <>
          <button className="button" disabled={!name.trim()} onClick={() => changeEffects({ ...settings,
            presets: presets.map((p, i) => i === index ? { ...p, name: name.trim() } : p) })}>{tr('Переименовать', 'Rename')}</button>
          <button className="button" onClick={() => add({ ...selected, name: selected.name.slice(0, 53) + tr(' копия', ' copy') })}>{tr('Дублировать', 'Duplicate')}</button>
          <button className="button" onClick={() => {
            if (!window.confirm(tr('Удалить пресет «', 'Delete preset “') + selected.name + tr('»?', '”?'))) return
            changeEffects({ ...settings, presets: presets.filter((_, i) => i !== index) }); setIndex(-1); setName('')
          }}>{tr('Удалить', 'Delete')}</button>
        </>}
        <button className="button" onClick={() => void transfer(true)}><Upload size={14} />{tr('Импорт', 'Import')}</button>
        <button className="button" onClick={() => void transfer(false)}><Download size={14} />{tr('Экспорт', 'Export')}</button>
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  </div>
}
