import { useEffect, useRef, useState } from 'react'
import type { LibraryTrack } from '../types/library'
import { trackKey } from '../types/track'

export function useTrackSelection(tracks: readonly LibraryTrack[], rows: readonly LibraryTrack[]) {
  const [choosing, setChoosing] = useState(false)
  const [checked, setChecked] = useState<Set<string>>(() => new Set())
  const anchor = useRef<string | null>(null)
  const selectButton = useRef<HTMLButtonElement>(null)
  const chosen = checked.size ? tracks.filter(track => checked.has(trackKey(track))) : []

  function clearSelection() {
    setChecked(new Set())
    anchor.current = null
    selectButton.current?.focus({ preventScroll: true })
  }

  function exitSelection() {
    setChoosing(false)
    clearSelection()
    requestAnimationFrame(() => selectButton.current?.focus({ preventScroll: true }))
  }

  function selectAll() {
    setChoosing(true)
    setChecked(new Set(tracks.map(trackKey)))
    anchor.current = null
  }

  function choose(key: string, range: boolean) {
    const start = range ? rows.findIndex(track => trackKey(track) === anchor.current) : -1
    const end = rows.findIndex(track => trackKey(track) === key)
    setChoosing(true)
    if (start >= 0 && end >= 0) {
      const keys = rows.slice(Math.min(start, end), Math.max(start, end) + 1).map(trackKey)
      setChecked(previous => new Set([...previous, ...keys]))
    } else {
      anchor.current = key
      setChecked(previous => {
        const next = new Set(previous)
        if (!range && next.has(key)) next.delete(key)
        else next.add(key)
        return next
      })
    }
  }

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || selectButton.current?.closest('[inert]') ||
          document.querySelector('dialog[open]')) return
      if (choosing && event.key === 'Escape') {
        event.preventDefault()
        exitSelection()
      } else if (tracks.length && event.ctrlKey && !event.altKey && !event.shiftKey &&
          (event.code === 'KeyA' || event.key.toLowerCase() === 'a') &&
          !(event.target instanceof HTMLElement && (event.target.isContentEditable ||
            event.target.closest('input:not([type="checkbox"]), textarea, select')))) {
        event.preventDefault()
        selectAll()
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  })

  return { selection: { active: choosing, keys: checked, choose }, chosen, selectButton, selectAll, clearSelection,
    exitSelection, toggleSelection: () => choosing ? exitSelection() : setChoosing(true) }
}
