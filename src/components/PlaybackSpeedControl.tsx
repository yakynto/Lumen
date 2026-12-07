import { Minus, Plus, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../renderer/language'
import { usePreferences } from '../store/preferences'
import { playback } from '../store/usePlayback'
import { defaultPlaybackRate, playbackRates } from '../types/playbackSpeed'

const label = (rate: number) => `${rate}×`

export function PlaybackSpeedControl({ providerId, active = true }: { providerId: string; active?: boolean }) {
  const rate = usePreferences(state => state.playbackRate)
  const setRate = usePreferences(state => state.setPlaybackRate)
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const slider = useRef<HTMLInputElement>(null)
  const available = playback.supportsSpeed(providerId)
  const shown = available ? rate : defaultPlaybackRate
  const position = playbackRates.indexOf(shown)
  const title = t('Скорость воспроизведения')
  const unavailable = providerId === 'soundcloud' ? t('Плеер SoundCloud не поддерживает изменение скорости.') :
    t('Источник не поддерживает изменение скорости.')
  const select = (index: number) => {
    const next = playbackRates[index]
    if (available && next !== undefined) setRate(next)
  }

  const place = useCallback(() => {
    const bounds = trigger.current?.getBoundingClientRect()
    if (!bounds || !panel.current) return
    panel.current.style.setProperty('--speed-anchor-x', bounds.left + bounds.width / 2 + 'px')
    panel.current.style.setProperty('--speed-anchor-bottom', Math.max(8, innerHeight - bounds.top + 8) + 'px')
  }, [])

  useEffect(() => {
    const reposition = () => { if (panel.current?.matches(':popover-open')) place() }
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [place])

  useLayoutEffect(() => {
    if ((!active || !available) && panel.current?.matches(':popover-open')) panel.current.hidePopover()
  }, [active, available])

  return <>
    <button ref={trigger} type="button" className="button speed-trigger" popoverTarget={active && available ? id : undefined}
      aria-disabled={!available || undefined} aria-haspopup={available ? 'dialog' : undefined}
      aria-label={available ? `${title} · ${label(shown)}` : `${title}. ${unavailable}`}
      onKeyDown={event => { if (event.key === ' ') event.stopPropagation() }}
      title={available ? title : unavailable}>{label(shown)}</button>
    {createPortal(<div ref={panel} id={id} popover="auto" role="dialog" aria-labelledby={id + '-title'}
      className="speed-popover" onBeforeToggle={event => {
        if (event.newState === 'open') place()
      }} onToggle={event => {
        if (event.newState === 'open') slider.current?.focus({ preventScroll: true })
      }} onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Escape') {
          event.preventDefault()
          panel.current?.hidePopover()
          trigger.current?.focus({ preventScroll: true })
        }
      }}>
      <h2 id={id + '-title'}>{title}</h2>
      <div className="speed-stepper">
        <button type="button" className="icon-button" aria-label={t('Уменьшить скорость')}
          disabled={position === 0} onClick={() => select(position - 1)}><Minus size={16} /></button>
        <output key={shown} aria-hidden="true">{label(shown)}</output>
        <button type="button" className="icon-button" aria-label={t('Увеличить скорость')}
          disabled={position === playbackRates.length - 1} onClick={() => select(position + 1)}><Plus size={16} /></button>
      </div>
      <div className="speed-scale" style={{ '--speed-position': position / (playbackRates.length - 1) } as CSSProperties}>
        <div className="speed-slider">
          <div className="speed-rail" aria-hidden="true"><i /><span /></div>
          <input ref={slider} type="range" min={0} max={playbackRates.length - 1} step={1} value={position}
            aria-label={title} aria-valuetext={label(shown)} onChange={event => select(event.currentTarget.valueAsNumber)} />
        </div>
        <div className="speed-stops">
          {playbackRates.map((choice, index) => <button key={choice} type="button" aria-pressed={rate === choice}
            onClick={() => select(index)}>{label(choice)}</button>)}
        </div>
      </div>
      <button type="button" className="button speed-reset" disabled={rate === defaultPlaybackRate}
        onClick={() => setRate(defaultPlaybackRate)}><RotateCcw size={13} />{t('Сбросить до 1×')}</button>
    </div>, document.body)}
  </>
}
