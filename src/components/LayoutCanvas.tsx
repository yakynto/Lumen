import { createContext, useContext, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { itemZoom, layoutBox, resolvedItem, withBuiltinLayout, type LayoutArea, type LayoutBox } from '../renderer/layoutGeometry'
import type { LayoutDesign, LayoutPart } from '../types/fullscreenLayout'
import type { FullscreenAppearance } from '../types/settings'
import { followsClassic, withClassicReference, type ClassicReference } from './classicLayoutReference'

export type LayoutSlot = (id: LayoutPart, content: ReactNode) => ReactNode
interface Canvas {
  design: LayoutDesign
  draft: LayoutDesign
  reference?: ClassicReference | undefined
  appearance: FullscreenAppearance
  area: LayoutArea
  editing: boolean
  selection: LayoutPart[]
}
const CanvasContext = createContext<Canvas | null>(null)
const corners = ['-1,-1', '1,-1', '-1,1', '1,1']

export function writeLayoutBox(element: HTMLElement | null, box: LayoutBox) {
  if (!element) return
  element.style.left = box.x + '%'
  element.style.top = box.y + '%'
  element.style.width = box.width + '%'
  element.style.height = box.height + '%'
}

export const layoutSlot: LayoutSlot = (id, children) => <LayoutPartView key={id} id={id}>{children}</LayoutPartView>

function LayoutPartView({ id, children }: { id: LayoutPart; children: ReactNode }) {
  const { design, draft, reference, appearance, area, editing, selection } = useContext(CanvasContext)!
  const item = resolvedItem(design, id)
  const box = layoutBox(id, item, appearance, area)
  const selected = selection.includes(id)
  if (id === 'lyrics' && item.hidden && !(editing && selected)) return null
  const ink = item.color === 'auto' ? undefined : item.color === 'theme' ? 'var(--accent)' : item.color
  const zoom = itemZoom(id, item, appearance)
  const style = {
    left: box.x + '%', top: box.y + '%', width: box.width + '%', height: box.height + '%',
    '--layout-opacity': item.opacity / 100, '--layout-ink': ink, '--layout-zoom': zoom,
    '--layout-font': item.fontSize === undefined ? undefined : item.fontSize * zoom + 'px',
    '--layout-weight': item.weight, '--layout-radius': item.radius === undefined ? undefined : item.radius * zoom + 'px',
    '--layout-line-height': item.lineHeight, '--layout-alignment': item.alignment,
    '--layout-line-origin': item.alignment === 'end' ? 'right' : item.alignment === 'center' ? 'center' : undefined,
    '--layout-inactive': item.inactiveColor === 'auto' ? undefined : item.inactiveColor,
    '--layout-thickness': item.thickness === undefined ? undefined : item.thickness * zoom + 'px',
    '--layout-icon': item.iconSize === undefined ? undefined : item.iconSize * zoom + 'px',
    '--layout-volume-zoom': id === 'volume' && draft.classicReference ? reference?.volumeZoom : undefined,
  } as CSSProperties
  return <div hidden={item.hidden && !(editing && selected)} data-layout-part={id} data-selected={selected || undefined} data-locked={item.locked || undefined}
    data-layout-hidden={item.hidden || undefined} data-follows-classic={followsClassic(draft, id, reference) || undefined}
    className="layout-item" style={style}>
    <div className="layout-item-content" inert={editing || undefined}>{children}</div>
    {editing && selection.at(-1) === id && !item.locked && !item.hidden && corners.map(corner =>
      <span className="layout-handle" key={corner} data-corner={corner} aria-hidden="true" />)}
  </div>
}

export function LayoutCanvas({ design, appearance, children, canvas, editing = false, selection = [],
  handlers, onArea, reference }: {
  design: LayoutDesign; appearance: FullscreenAppearance; children: ReactNode; canvas?: RefObject<HTMLDivElement | null>
  editing?: boolean; selection?: LayoutPart[]
  onArea?: (area: LayoutArea) => void
  reference?: ClassicReference | undefined
  handlers?: Pick<React.ComponentProps<'div'>, 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onLostPointerCapture'>
}) {
  const inner = useRef<HTMLDivElement>(null)
  const target = canvas ?? inner
  const [area, setArea] = useState<LayoutArea>({ width: 1280, height: 720 })
  const resolved = withBuiltinLayout(withClassicReference(design, reference, appearance), appearance, area)
  useLayoutEffect(() => {
    if (!reference) return
    for (const [part, element] of Object.entries(reference.elements)) {
      const visible = followsClassic(design, part as LayoutPart, reference)
      element.toggleAttribute('data-layout-suppressed', !visible)
      element.inert = editing || !visible
    }
    return () => {
      for (const element of Object.values(reference.elements)) {
        element.removeAttribute('data-layout-suppressed')
        element.inert = false
      }
    }
  }, [reference, design, editing])
  useLayoutEffect(() => {
    const node = target.current!
    let measured: LayoutArea | undefined
    let frame = 0
    const fit = ({ width, height }: LayoutArea) => {
      if (!width || !height || (measured?.width === width && measured.height === height)) return
      measured = { width, height }
      node.setAttribute('data-layout-fitting', '')
      setArea(measured)
      onArea?.(measured)
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => node.removeAttribute('data-layout-fitting')) })
    }
    const observer = new ResizeObserver(([entry]) => { if (entry) fit(entry.contentRect) })
    observer.observe(node)
    // Computed dimensions share CSS pixels with the grid, including when a settings preview is transformed.
    const size = getComputedStyle(node)
    fit({ width: parseFloat(size.width), height: parseFloat(size.height) })
    return () => { observer.disconnect(); cancelAnimationFrame(frame) }
  }, [target, onArea])
  return <div ref={target} className="layout-canvas full-content" data-editing={editing || undefined}
    data-adaptive-preset={design.adaptive ? design.base : undefined} data-preset-version={design.presetVersion}
    data-classic-reference={design.classicReference} {...handlers}>
    <CanvasContext.Provider value={{ design: resolved, draft: design, reference, appearance, area, editing, selection }}>{children}</CanvasContext.Provider>
    {editing && <><i className="layout-guide-x" aria-hidden="true" /><i className="layout-guide-y" aria-hidden="true" /></>}
  </div>
}
