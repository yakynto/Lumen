import { useEffect, useState } from 'react'
import { AudioLines, RefreshCw, SlidersHorizontal, ThumbsDown } from 'lucide-react'
import { t } from '../renderer/language'
import { useLibrary } from '../store/useLibrary'
import { wavePlayback } from '../store/usePlayback'
import { openWaveSettings } from '../store/useWavePreferences'
import { trackKey, type TrackKey } from '../types/track'
import { IconButton } from './ui'
import type { LayoutSlot } from './LayoutCanvas'

export function WaveDislike({ track }: { track: TrackKey }) {
  const { providerId, trackId } = track
  const id = trackKey(track)
  const [reaction, setReaction] = useState<{ id: string; value: boolean }>()
  const [pending, setPending] = useState(false)
  const value = reaction?.id === id && reaction.value
  useEffect(() => {
    let active = true
    let revision = 0
    const refresh = () => {
      const request = ++revision
      void window.lumen.waveDisliked({ providerId, trackId }).then(value => {
        if (active && request === revision) setReaction({ id, value })
      }).catch(() => {})
    }
    refresh()
    const dispose = window.lumen.onWaveChanged(refresh)
    return () => { active = false; dispose() }
  }, [id, providerId, trackId])
  return <IconButton icon={ThumbsDown} disabled={pending} label={t(value ? 'Отменить дизлайк в Wave' : 'Поставить дизлайк в Wave')}
    aria-pressed={value} onClick={() => {
      setPending(true)
      void window.lumen.waveDislike({ providerId, trackId }, !value)
        .then(() => setReaction({ id, value: !value }))
        .catch(() => useLibrary.setState({ message: t('Не удалось сохранить реакцию Wave.') }))
        .finally(() => setPending(false))
    }} />
}

export function WaveBadge() {
  return <span className="wave-badge"><AudioLines size={12} aria-hidden="true" />Lumen Wave</span>
}

export function WaveControls({ track, slot }: { track?: TrackKey | undefined; slot?: LayoutSlot }) {
  const dislike = track ? <WaveDislike track={track} /> :
    slot ? <IconButton icon={ThumbsDown} disabled label={t('Поставить дизлайк в Wave')} /> : null
  const rebuild = <IconButton icon={RefreshCw} label={t('Перестроить очередь Wave')} onClick={wavePlayback.rebuild} />
  const settings = <IconButton icon={SlidersHorizontal} label={t('Настройки Wave')} onClick={openWaveSettings} />
  return <div className="wave-player-actions" aria-label="Lumen Wave">
    {slot ? slot('wave-dislike', dislike) : dislike}
    {slot ? slot('wave-rebuild', rebuild) : rebuild}
    {slot ? slot('wave-settings', settings) : settings}
  </div>
}
