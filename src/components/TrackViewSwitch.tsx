import { LayoutGrid, List } from 'lucide-react'
import { t } from '../renderer/language'
import { usePreferences } from '../store/preferences'
import { useLibrary } from '../store/useLibrary'
import type { AppSettings } from '../types/settings'

export function TrackViewSwitch({ setting, label }: { setting: 'favoritesView' | 'localView'; label: string }) {
  const view = usePreferences(state => state[setting])
  const save = usePreferences(state => state.save)
  function changeView(next: AppSettings['favoritesView']) {
    if (view === next) return
    void save({ [setting]: next }).catch(() => useLibrary.setState({ message: t('Не удалось сохранить изменения.') }))
  }

  return <div className="favorite-view-switch" role="group" aria-label={label}>
    <button type="button" className="button" aria-pressed={view === 'list'} onClick={() => changeView('list')}>
      <List size={15} aria-hidden="true" />{t('Список')}
    </button>
    <button type="button" className="button" aria-pressed={view === 'grid'} onClick={() => changeView('grid')}>
      <LayoutGrid size={15} aria-hidden="true" />{t('Сетка')}
    </button>
  </div>
}
