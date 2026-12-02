import { useRef, useState, type DragEvent } from 'react'

export function useReorderDrag<T extends string | number>(kind: 'queue' | 'playlist', move: (from: T, to: T) => void) {
  const source = useRef<T | null>(null)
  const [dragged, setDragged] = useState<T | null>(null)
  const [target, setTarget] = useState<T | null>(null)
  const clear = () => { source.current = null; setDragged(null); setTarget(null) }

  return {
    classFor(id: T) {
      return id === dragged ? ' is-dragging' : id === target ? ' is-drop-target' : ''
    },
    handle(id: T) {
      return {
        draggable: true,
        onDragStart(event: DragEvent) {
          source.current = id
          setDragged(id)
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/x-lumen-' + kind, String(id))
        },
        onDragEnd: clear,
      }
    },
    row(id: T) {
      return {
        onDragOver(event: DragEvent) {
          if (source.current === null) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          setTarget(id === source.current ? null : id)
        },
        onDragLeave(event: DragEvent) {
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
          setTarget(previous => previous === id ? null : previous)
        },
        onDrop(event: DragEvent) {
          const from = source.current
          if (from === null) return
          event.preventDefault()
          event.stopPropagation()
          clear()
          if (from !== id) move(from, id)
        },
      }
    },
  }
}
