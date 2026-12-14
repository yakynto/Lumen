import { useEffect } from 'react'
import { create } from 'zustand'
import type { RecognitionState } from '../types/lyricsRecognition'

const useRecognitionState = create<{ value: RecognitionState | null }>(() => ({ value: null }))
let subscribed = false

export function useLyricsRecognition() {
  useEffect(() => {
    if (subscribed) return
    subscribed = true
    let updated = false
    window.lumen.lyricsRecognition.onState(value => {
      updated = true
      useRecognitionState.setState({ value })
    })
    void window.lumen.lyricsRecognition.state().then(value => {
      if (!updated) useRecognitionState.setState({ value })
    }).catch(() => {})
  }, [])
  return useRecognitionState(store => store.value)
}
