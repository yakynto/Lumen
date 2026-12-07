import { Play, SlidersHorizontal, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { t } from '../renderer/language'
import { playback, wavePlayback } from '../store/usePlayback'
import { openWaveSettings, useWavePreferences } from '../store/useWavePreferences'
import { IconButton } from './ui'

export function WaveVisual({ running = false }: { running?: boolean }) {
  return <div className="wave-visual" aria-hidden="true" data-running={running}>
    <i /><i /><i /><i /><i />
  </div>
}

export function WaveCard({ ready, start }: { ready: boolean; start: () => void }) {
  const { status, direction } = useStore(wavePlayback.store)
  const phase = useStore(playback.store, state => state.phase)
  const { data, load } = useWavePreferences()
  const ref = useRef<HTMLElement>(null)
  const [visible, setVisible] = useState(false)
  const active = status !== 'idle'
  const running = active && visible && phase === 'Playing'
  const statusText = status === 'searching' ? 'Подбираем треки…' : status === 'waiting' ?
    'Пока нет доступных треков. Продолжаем поиск.' : active ? phase === 'Paused' ? 'Волна на паузе' : 'Волна активна' : 'Готова к запуску'

  useEffect(() => {
    let intersects = false
    const update = () => setVisible(intersects && document.visibilityState === 'visible')
    const observer = new IntersectionObserver(([entry]) => { intersects = !!entry?.isIntersecting; update() })
    observer.observe(ref.current!)
    document.addEventListener('visibilitychange', update)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  useEffect(() => { if (ready) void load().catch(() => {}) }, [ready, load])

  const profile = data?.profile
  return <section className="home-wave" aria-labelledby="home-wave-title" ref={ref} data-active={active}>
    <WaveVisual running={running} />
    <div className="wave-hero-top">
      <span className="wave-state" role="status"><i aria-hidden="true" />{t(statusText)}</span>
      <IconButton icon={SlidersHorizontal} disabled={!ready} label={t('Настройки Wave')} onClick={openWaveSettings} />
    </div>
    <div className="wave-hero-copy">
      <h2 id="home-wave-title">Lumen Wave</h2>
      <p>{direction || t('Знакомые треки и новые находки в непрерывной подборке.')}</p>
      <button className="button wave-toggle" data-wave-toggle type="button" disabled={!ready} onClick={active ? wavePlayback.stop : start}>
        {active ? <Square size={17} /> : <Play size={17} />}
        {t(active ? 'Остановить волну' : 'Запустить волну')}
      </button>
    </div>
    {profile && !!(profile.genres.length || profile.artists.length) && <div className="wave-profile">
      {profile.genres.length > 0 && <div><small>{t('Любимые жанры')}</small><p>{profile.genres.slice(0, 3).join(' · ')}</p></div>}
      {profile.artists.length > 0 && <div><small>{t('Любимые исполнители')}</small><p>{profile.artists.slice(0, 3).join(' · ')}</p></div>}
    </div>}
  </section>
}
