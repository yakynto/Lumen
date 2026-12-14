import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { Grid2X2, Link2, Redo2, RotateCcw, Save, SlidersHorizontal, Undo2, Unlink2, X } from 'lucide-react'
import { changeItems, clamp, gridSizes, itemWidthZoom, itemZoom, layoutBox, moveBoxes, percentGrid, resizeBox,
  resolvedItem, snapAxis, withBuiltinLayout, type LayoutArea } from '../renderer/layoutGeometry'
import { builtinLayout, layoutParts, layoutPresets, layoutRanges, type LayoutDesign, type LayoutItem, type LayoutPart, type LayoutPreset } from '../types/fullscreenLayout'
import type { FullscreenAppearance } from '../types/settings'
import { saveFullscreenLayout, useFullscreenLayouts } from '../store/fullscreenLayouts'
import { LayoutCanvas, writeLayoutBox } from './LayoutCanvas'
import { lt } from './LayoutLibrary'
import { followsClassic, withClassicReference, type ClassicReference } from './classicLayoutReference'

const names: Record<LayoutPart, [string, string]> = {
  cover: ['Обложка', 'Artwork'], title: ['Название трека', 'Track title'], artist: ['Исполнитель', 'Artist'], favorite: ['Лайк', 'Like'],
  progress: ['Полоса прогресса', 'Progress bar'], elapsed: ['Текущее время', 'Elapsed time'], duration: ['Длительность', 'Duration'],
  play: ['Воспроизведение и пауза', 'Play / pause'], previous: ['Предыдущий трек', 'Previous track'], next: ['Следующий трек', 'Next track'],
  shuffle: ['Перемешивание', 'Shuffle'], repeat: ['Повтор', 'Repeat'], volume: ['Громкость', 'Volume'], speed: ['Скорость', 'Speed'],
  queue: ['Очередь', 'Queue'], logo: ['Логотип Lumen', 'Lumen logo'], 'wave-badge': ['Метка Lumen Wave', 'Lumen Wave badge'],
  'wave-dislike': ['Дизлайк Wave', 'Wave dislike'], 'wave-rebuild': ['Перестроить очередь Wave', 'Rebuild Wave queue'],
  'wave-settings': ['Настройки Wave', 'Wave settings'], lyrics: ['Текст песни', 'Lyrics panel'],
}
const nameOf = (id: LayoutPart) => lt(...names[id])
const keys = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const
const isText = (part: LayoutPart) => ['title', 'artist', 'elapsed', 'duration', 'speed', 'queue', 'wave-badge', 'lyrics'].includes(part)
const hasIcon = (part: LayoutPart) => !['cover', 'title', 'artist', 'progress', 'elapsed', 'duration', 'speed', 'lyrics'].includes(part)

interface History { past: LayoutDesign[]; present: LayoutDesign; future: LayoutDesign[] }
interface Gesture {
  pointer: number
  x: number
  y: number
  lead: LayoutPart
  parts: LayoutPart[]
  corner: number[] | undefined
  rect: DOMRect
  original: LayoutDesign
  next: LayoutDesign
}

export function LayoutEditor({ initial, reference, appearance, finish, children, newLayout = false }: {
  initial: LayoutDesign; reference?: ClassicReference | undefined; appearance: FullscreenAppearance; finish: () => void; children: ReactNode; newLayout?: boolean
}) {
  const { active, layouts } = useFullscreenLayouts()
  const current = newLayout ? undefined : layouts.find(layout => layout.id === active)
  const [history, setHistory] = useState<History>(() => ({ past: [], present: initial, future: [] }))
  const draft = history.present
  const [selection, select] = useState<LayoutPart[]>([])
  const [name, setName] = useState(current?.name ?? lt('Моя компоновка', 'My layout'))
  const [panel, showPanel] = useState(true)
  const [grid, setGrid] = useState(true)
  const [cellSize, setCellSize] = useState(24)
  const [area, setArea] = useState<LayoutArea>()
  const design = effective(draft, area)
  const [snap, setSnap] = useState(true)
  const [center, setCenter] = useState(true)
  const [guides, setGuides] = useState(true)
  const [error, setError] = useState('')
  const canvas = useRef<HTMLDivElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | undefined>(undefined)
  const primary = selection.at(-1)
  const item = primary && resolvedItem(design, primary)
  const box = primary && item && area && layoutBox(primary, item, appearance, area)
  const values = primary && item && box ? {
    ...item, x: box.x, y: box.y,
    width: item.autoWidth ? box.width / itemWidthZoom(primary, item, appearance) : item.width,
    height: item.autoHeight ? box.height / itemZoom(primary, item, appearance) : item.height,
  } : item
  useLayoutEffect(() => { surface.current?.focus({ preventScroll: true }) }, [])

  function effective(source: LayoutDesign, size: LayoutArea | undefined) {
    return withBuiltinLayout(withClassicReference(source, reference, appearance), appearance, size)
  }

  function apply(next: LayoutDesign) {
    setHistory(previous => JSON.stringify(previous.present) === JSON.stringify(next) ? previous :
      { past: [...previous.past.slice(-79), previous.present], present: next, future: [] })
  }
  function undo() {
    setHistory(state => state.past.length ? { present: state.past.at(-1)!, past: state.past.slice(0, -1),
      future: [state.present, ...state.future] } : state)
  }
  function redo() {
    setHistory(state => state.future.length ? { present: state.future[0]!, past: [...state.past, state.present],
      future: state.future.slice(1) } : state)
  }
  function property(patch: Partial<LayoutItem>) {
    if (primary) apply(changeItems(draft, { [primary]: patch }))
  }
  function groupMembers(id: LayoutPart) {
    const group = resolvedItem(design, id).group
    return group ? layoutParts.filter(part => resolvedItem(design, part).group === group) : [id]
  }
  function assignGroup(unlink: boolean) {
    const id = crypto.randomUUID()
    if (unlink) {
      const members = new Set(selection.flatMap(groupMembers))
      const items = { ...draft.items }
      for (const part of members) {
        const { group: _group, ...remaining } = items[part] ?? {}
        items[part] = remaining
      }
      apply({ ...draft, items })
    } else apply(changeItems(draft, Object.fromEntries(selection.map(part => [part, { group: id }]))))
  }

  function move(origin: LayoutDesign, parts: LayoutPart[], area: LayoutArea, x: number, y: number) {
    const resolved = effective(origin, area)
    const boxes = parts.map(id => layoutBox(id, resolvedItem(resolved, id), appearance, area))
    const { dx, dy } = moveBoxes(boxes, x, y)
    if (!dx && !dy) return origin
    return changeItems(origin, Object.fromEntries(parts.map((id, index) => [id, { x: boxes[index]!.x + dx, y: boxes[index]!.y + dy }])))
  }

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      const stop = () => { event.preventDefault(); event.stopImmediatePropagation() }
      if (event.key === 'Escape') { stop(); finish(); return }
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea')) return
      if ((event.ctrlKey || event.metaKey) && event.code === 'KeyZ') {
        stop()
        if (!gesture.current) { if (event.shiftKey) redo(); else undo() }
        return
      }
      if (event.target instanceof HTMLElement && event.target.closest('select')) return
      const delta = keys[event.key as keyof typeof keys]
      if (!delta || !canvas.current || !selection.length || gesture.current) return
      stop()
      const parts = selection.filter(id => !resolvedItem(design, id).locked)
      const rect = canvas.current.getBoundingClientRect()
      const step = event.shiftKey ? 10 : 1
      if (parts.length && rect.width && rect.height) apply(move(draft, parts, rect,
        delta[0] * step * 100 / rect.width, delta[1] * step * 100 / rect.height))
    }
    window.addEventListener('keydown', handle, true)
    return () => window.removeEventListener('keydown', handle, true)
  })

  function begin(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary || gesture.current || !(event.target instanceof Element)) return
    const node = event.target.closest<HTMLElement>('[data-layout-part]')
    const id = layoutParts.find(part => part === node?.dataset.layoutPart)
    surface.current?.focus({ preventScroll: true })
    if (!id) { select([]); return }
    const group = groupMembers(id)
    if (event.shiftKey || event.ctrlKey || event.metaKey) {
      select(selection.includes(id) ? selection.filter(part => !group.includes(part)) :
        [...new Set([...selection, ...group.filter(part => part !== id), id])])
      return
    }
    const next = [...(selection.includes(id) ? selection : group).filter(part => part !== id), id]
    select(next)
    if (resolvedItem(design, id).locked) return
    const corner = (event.target as HTMLElement).dataset.corner?.split(',').map(Number)
    const parts = corner ? [id] : next.filter(part => !resolvedItem(design, part).locked)
    const rect = event.currentTarget.getBoundingClientRect()
    event.currentTarget.setPointerCapture(event.pointerId)
    gesture.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, lead: id, parts, corner,
      rect, original: draft, next: draft }
    event.currentTarget.dataset.dragging = 'true'
  }

  function update(event: PointerEvent<HTMLDivElement>) {
    const drag = gesture.current
    if (!drag || drag.pointer !== event.pointerId) return
    const node = event.currentTarget
    const area = node.getBoundingClientRect()
    const dx = (event.clientX - drag.x + drag.rect.left - area.left) / area.width * 100
    const dy = (event.clientY - drag.y + drag.rect.top - area.top) / area.height * 100
    const original = effective(drag.original, area)
    const lead = resolvedItem(original, drag.lead)
    const box = layoutBox(drag.lead, lead, appearance, area)
    let xGuide: number | undefined
    let yGuide: number | undefined
    if (drag.corner) {
      const [fromX, fromY] = drag.corner as [number, number]
      const right = box.x + fromX * box.width / 2
      const bottom = box.y + fromY * box.height / 2
      const resizeX = snap ? percentGrid(right + dx, area.width, cellSize) - right : dx
      const resizeY = snap ? percentGrid(bottom + dy, area.height, cellSize) - bottom : dy
      const resized = resizeBox(box, fromX, fromY, resizeX, resizeY, drag.lead === 'cover')
      const zoom = itemZoom(drag.lead, lead, appearance)
      drag.next = changeItems(drag.original, { [drag.lead]: { x: resized.x, y: resized.y,
        width: clamp(resized.width / itemWidthZoom(drag.lead, lead, appearance), ...layoutRanges.width),
        height: clamp(resized.height / zoom, ...layoutRanges.height) } })
    } else {
      const moving = drag.parts.map(id => layoutBox(id, resolvedItem(original, id), appearance, area))
      const min = moveBoxes(moving, -Infinity, -Infinity)
      const max = moveBoxes(moving, Infinity, Infinity)
      const other = guides ? layoutParts.filter(id => !drag.parts.includes(id) && !resolvedItem(original, id).hidden &&
        !!node.querySelector(`[data-layout-part="${id}"]`)).map(id => layoutBox(id, resolvedItem(original, id), appearance, area)) : []
      const snapTo = (axis: 'x' | 'y', size: 'width' | 'height', delta: number, pixels: number) => {
        const value = box[axis] + delta
        const screenCenter = center && Math.abs(50 - value) < 650 / pixels
        if (screenCenter) return { value: 50, point: 50 }
        const aligned = snapAxis(value, box[size], other.flatMap(b => [b[axis], b[axis] - b[size] / 2, b[axis] + b[size] / 2]), 600 / pixels)
        const key = axis === 'x' ? 'dx' : 'dy'
        return aligned.point === undefined && snap ? { value: percentGrid(value, pixels, cellSize,
          box[axis] + min[key], box[axis] + max[key]) } : aligned
      }
      const x = snapTo('x', 'width', dx, area.width)
      const y = snapTo('y', 'height', dy, area.height)
      xGuide = x.point
      yGuide = y.point
      drag.next = move(drag.original, drag.parts, area, x.value - box.x, y.value - box.y)
      const placed = layoutBox(drag.lead, resolvedItem(effective(drag.next, area), drag.lead), appearance, area)
      if (Math.abs(placed.x - x.value) > .001) xGuide = undefined
      if (Math.abs(placed.y - y.value) > .001) yGuide = undefined
    }
    const next = effective(drag.next, area)
    for (const id of drag.parts) {
      const frame = node.querySelector<HTMLElement>(`[data-layout-part="${id}"]`)
      const displaced = followsClassic(drag.original, id, reference) && !followsClassic(drag.next, id, reference)
      frame?.toggleAttribute('data-layout-preview', displaced)
      if (followsClassic(drag.original, id, reference)) reference?.elements[id]?.toggleAttribute('data-layout-suppressed', displaced)
      writeLayoutBox(frame, layoutBox(id, resolvedItem(next, id), appearance, area))
    }
    for (const [axis, guide] of [['x', xGuide], ['y', yGuide]] as const) {
      node.toggleAttribute('data-guide-' + axis, guide !== undefined)
      if (guide === undefined) node.style.removeProperty('--layout-guide-' + axis)
      else node.style.setProperty('--layout-guide-' + axis, guide + '%')
    }
  }

  function end(event: PointerEvent<HTMLDivElement>, cancel = false) {
    const drag = gesture.current
    if (!drag || drag.pointer !== event.pointerId) return
    gesture.current = undefined
    const node = event.currentTarget
    const settled = cancel ? drag.original : drag.next
    const area = node.getBoundingClientRect()
    const measured = effective(settled, area)
    if (!cancel) apply(settled)
    for (const id of drag.parts) {
      const frame = node.querySelector<HTMLElement>(`[data-layout-part="${id}"]`)
      frame?.removeAttribute('data-layout-preview')
      if (followsClassic(drag.original, id, reference)) {
        reference?.elements[id]?.toggleAttribute('data-layout-suppressed', !followsClassic(settled, id, reference))
      }
      if (cancel) writeLayoutBox(frame, layoutBox(id, resolvedItem(measured, id), appearance, area))
    }
    node.style.removeProperty('--layout-guide-x')
    node.style.removeProperty('--layout-guide-y')
    node.removeAttribute('data-guide-x')
    node.removeAttribute('data-guide-y')
    delete node.dataset.dragging
  }

  function save(asNew = false) {
    if (gesture.current) return
    try { saveFullscreenLayout({ name, design: draft }, asNew ? undefined : current?.id); finish() }
    catch { setError(lt('Не удалось сохранить. Введите название длиной до 64 символов и проверьте число компоновок.', 'Could not save. Enter a name of up to 64 characters and check the number of saved layouts.')) }
  }

  return <div className="layout-surface" ref={surface} tabIndex={-1} data-classic-reference={draft.classicReference}
    data-inspector={panel || undefined} aria-label="Lumen Layout">
    {grid && <div className="layout-grid" aria-hidden="true" style={{ '--layout-cell': cellSize + 'px' } as CSSProperties} />}
    <div className="layout-workspace" tabIndex={0} aria-label={lt('Рабочая область компоновки', 'Layout workspace')}
      onScroll={event => {
        const { scrollLeft, scrollTop } = event.currentTarget
        surface.current?.style.setProperty('--layout-scroll-x', scrollLeft + 'px')
        surface.current?.style.setProperty('--layout-scroll-y', scrollTop + 'px')
      }}>
      <LayoutCanvas design={draft} reference={reference} appearance={appearance} editing selection={selection} canvas={canvas} onArea={setArea}
        handlers={{ onPointerDown: begin, onPointerMove: update, onPointerUp: end, onPointerCancel: event => end(event, true),
          onLostPointerCapture: event => end(event, true) }}>{children}</LayoutCanvas>
    </div>
    <div className="layout-toolbar" aria-label={lt('Инструменты компоновки', 'Layout tools')}>
      <strong>Lumen Layout</strong>
      <select className="select" aria-label={lt('Основа компоновки', 'Base layout')} value={design.base} onChange={event => {
        const base = event.currentTarget.value as LayoutPreset
        apply(builtinLayout(base))
      }}>{layoutPresets.map(preset => <option key={preset}>{preset}</option>)}</select>
      <button type="button" className="icon-button" title={lt('Выбор элемента и свойства', 'Elements and properties')}
        aria-label={lt('Выбор элемента и свойства', 'Elements and properties')} aria-pressed={panel} onClick={() => showPanel(!panel)}><SlidersHorizontal /></button>
      <button type="button" className="icon-button" title={lt('Сетка', 'Grid')} aria-label={lt('Сетка', 'Grid')}
        aria-pressed={grid} onClick={() => setGrid(!grid)}><Grid2X2 /></button>
      <button type="button" className="icon-button" title="Ctrl+Z" aria-label={lt('Отменить действие', 'Undo')} disabled={!history.past.length} onClick={undo}><Undo2 /></button>
      <button type="button" className="icon-button" title="Ctrl+Shift+Z" aria-label={lt('Повторить действие', 'Redo')} disabled={!history.future.length} onClick={redo}><Redo2 /></button>
      <button type="button" className="icon-button" title={lt('Сбросить компоновку', 'Reset layout')}
        aria-label={lt('Сбросить компоновку', 'Reset layout')} onClick={() =>
          apply(design.base === 'Classic' || draft.adaptive ? builtinLayout(design.base) : { base: design.base, items: {} })
        }><RotateCcw /></button>
      <button type="button" className="icon-button" title={lt('Отмена', 'Cancel')} aria-label={lt('Отмена', 'Cancel')} onClick={finish}><X /></button>
      <button type="button" className="button primary" onClick={() => save()}><Save size={15} />{lt('Сохранить', 'Save')}</button>
    </div>
    {panel && <aside className="layout-inspector" aria-label={lt('Свойства компоновки', 'Layout properties')}>
      <label className="layout-field">{lt('Название компоновки', 'Layout name')}
        <input className="select" value={name} onChange={event => setName(event.currentTarget.value)} maxLength={64} /></label>
      {current && <button type="button" className="button" onClick={() => save(true)}>{lt('Сохранить как новую', 'Save as new')}</button>}
      <label className="layout-field">{lt('Выбрать или вернуть элемент', 'Select or restore an element')}
        <select className="select" value={primary ?? ''} onChange={event => {
          const part = layoutParts.find(id => id === event.currentTarget.value)
          select(part ? [...groupMembers(part).filter(id => id !== part), part] : [])
          if (part) requestAnimationFrame(() => canvas.current?.querySelector(`[data-layout-part="${part}"]`)
            ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
        }}>
          <option value="">—</option>
          {layoutParts.map(id => <option key={id} value={id}>{nameOf(id)}{resolvedItem(design, id).hidden ? lt(' · скрыт', ' · hidden') : ''}</option>)}
        </select>
      </label>
      {primary && item && values && <div className="layout-properties">
        <h2>{nameOf(primary)}</h2>
        <div className="layout-fields">
          {([
            ['x', lt('Горизонталь, %', 'Horizontal, %')], ['y', lt('Вертикаль, %', 'Vertical, %')],
            ['width', lt('Ширина, %', 'Width, %')], ['height', lt('Высота, %', 'Height, %')],
            ['scale', lt('Масштаб, %', 'Scale, %')], ['opacity', lt('Непрозрачность, %', 'Opacity, %')],
            ...(isText(primary) ? [['fontSize', lt('Шрифт, px', 'Font, px')], ['weight', lt('Жирность', 'Font weight')]] as const : []),
            ...(primary === 'lyrics' ? [['lineHeight', lt('Межстрочное расстояние', 'Line spacing')]] as const : []),
            ...(primary === 'cover' ? [['radius', lt('Скругление, px', 'Radius, px')]] as const : []),
            ...(primary === 'progress' ? [['thickness', lt('Толщина, px', 'Thickness, px')]] as const : []),
            ...(hasIcon(primary) ? [['iconSize', lt('Иконка, px', 'Icon, px')]] as const : []),
          ] as const).map(([field, label]) => <label className="layout-field" key={field}>{label}
            <input key={values[field]} type="number" className="select" disabled={item.locked && (field === 'x' || field === 'y')}
              min={layoutRanges[field][0]} max={layoutRanges[field][1]} step={field === 'weight' ? 100 : .1}
              placeholder={lt('Авто', 'Auto')} defaultValue={values[field] === undefined ? '' : Math.round(values[field]! * 10) / 10}
              onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
              onBlur={event => {
                if (!Number.isFinite(event.currentTarget.valueAsNumber)) return
                const [min, max] = layoutRanges[field]
                const next = clamp(event.currentTarget.valueAsNumber, min, max)
                event.currentTarget.value = String(next)
                if (Math.round((values[field] ?? -1) * 10) / 10 !== next) property({ [field]: next })
              }} />
          </label>)}
        </div>
        <label className="layout-field">{primary === 'lyrics' ? lt('Цвет активной строки', 'Active line color') : lt('Цвет', 'Color')}
          <select className="select" value={item.color.startsWith('#') ? 'custom' : item.color}
            onChange={event => property({ color: event.currentTarget.value === 'custom' ? '#ffffff' : event.currentTarget.value })}>
            <option value="auto">{lt('Автоматический', 'Automatic')}</option>
            <option value="theme">{lt('Акцент темы', 'Theme accent')}</option>
            <option value="custom">{lt('Пользовательский', 'Custom')}</option>
          </select>
        </label>
        {item.color.startsWith('#') && <input type="color" aria-label={lt('Пользовательский цвет', 'Custom color')}
          value={item.color} onChange={event => property({ color: event.currentTarget.value })} />}
        {primary === 'lyrics' && <>
          <label className="layout-field">{lt('Выравнивание', 'Alignment')}
            <select className="select" value={item.alignment ?? 'start'} onChange={event => {
              const alignment = event.currentTarget.value as NonNullable<LayoutItem['alignment']>
              property({ alignment })
            }}><option value="start">{lt('Слева', 'Left')}</option><option value="center">{lt('По центру', 'Center')}</option>
              <option value="end">{lt('Справа', 'Right')}</option></select></label>
          <label className="layout-field">{lt('Цвет остальных строк', 'Inactive line color')}
            <input type="color" value={!item.inactiveColor || item.inactiveColor === 'auto' ? '#a0a0a0' : item.inactiveColor}
              onChange={event => property({ inactiveColor: event.currentTarget.value })} /></label>
          <button type="button" className="button" onClick={() => property({ inactiveColor: 'auto' })}>{lt('Цвет строк из темы', 'Use theme line color')}</button>
        </>}
        <label><input type="checkbox" checked={!item.hidden} onChange={event => property({ hidden: !event.currentTarget.checked })} />
          {lt('Видимый элемент', 'Visible element')}</label>
        <label><input type="checkbox" checked={item.locked} onChange={event => property({ locked: event.currentTarget.checked })} />
          {lt('Закрепить положение', 'Lock position')}</label>
        <div className="layout-library-actions">
          <button type="button" className="button" disabled={selection.length < 2} onClick={() => assignGroup(false)} title={lt('Выделите несколько элементов с Shift', 'Shift-click to select multiple elements')}>
            <Link2 size={14} />{lt('Сгруппировать', 'Group')}</button>
          <button type="button" className="icon-button" disabled={!item.group} onClick={() => assignGroup(true)} title={lt('Разгруппировать', 'Ungroup')}
            aria-label={lt('Разгруппировать', 'Ungroup')}><Unlink2 size={14} /></button>
          <button type="button" className="button" onClick={() => {
            const items = { ...draft.items }
            delete items[primary]
            apply({ ...draft, items })
          }}>{lt('Сбросить элемент', 'Reset element')}</button>
        </div>
      </div>}
      <fieldset className="layout-guides">
        <legend>{lt('Сетка и направляющие', 'Grid and guides')}</legend>
        <label className="layout-field">{lt('Размер ячейки', 'Cell size')}
          <select className="select" value={cellSize} onChange={event => setCellSize(Number(event.currentTarget.value))}>
            {gridSizes.map(size => <option key={size} value={size}>{size} × {size} px</option>)}
          </select>
        </label>
        <label><input type="checkbox" checked={snap} onChange={event => setSnap(event.currentTarget.checked)} />{lt('Привязка к сетке', 'Snap to grid')}</label>
        <label><input type="checkbox" checked={center} onChange={event => setCenter(event.currentTarget.checked)} />{lt('Привязка к центру', 'Snap to center')}</label>
        <label><input type="checkbox" checked={guides} onChange={event => setGuides(event.currentTarget.checked)} />{lt('Умные направляющие', 'Smart guides')}</label>
      </fieldset>
    </aside>}
    {error && <div className="layout-error" role="alert">{error}</div>}
  </div>
}
