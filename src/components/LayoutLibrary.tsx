import { useState } from 'react'
import { Copy, Download, Pencil, Trash2, Upload } from 'lucide-react'
import { locale } from '../renderer/language'
import { deleteFullscreenLayout, layoutPresetSelection, saveFullscreenLayout, selectFullscreenLayout, useFullscreenLayouts } from '../store/fullscreenLayouts'
import { layoutPresets } from '../types/fullscreenLayout'

export const lt = (ru: string, en: string) => locale() === 'en' ? en : ru

export function LayoutLibrary({ openEditor }: { openEditor: () => void }) {
  const { active, layouts } = useFullscreenLayouts()
  const current = layouts.find(layout => layout.id === active)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const change = async (action: () => void | Promise<void>) => {
    setBusy(true)
    setMessage('')
    try { await action() }
    catch { setMessage(lt('Не удалось выполнить операцию. Проверьте файл или число сохранённых компоновок.', 'Could not complete the action. Check the file or the number of saved layouts.')) }
    finally { setBusy(false) }
  }
  return <section className="layout-library" aria-labelledby="layout-library-title">
    <h3 id="layout-library-title">Lumen Layout</h3>
    <label className="layout-field">{lt('Активная компоновка', 'Active layout')}
      <select className="select" value={active} disabled={busy} onChange={event => {
        const id = event.currentTarget.value
        void change(() => selectFullscreenLayout(id))
      }}>
        <optgroup label={lt('Пресеты', 'Presets')}>{layoutPresets.map(preset => <option key={preset} value={layoutPresetSelection(preset)}>{preset}</option>)}</optgroup>
        {!!layouts.length && <optgroup label="Custom">{layouts.map(layout => <option key={layout.id} value={layout.id}>{layout.name}</option>)}</optgroup>}
      </select>
    </label>
    <div className="layout-library-actions">
      <button id="open-fullscreen-layout" className="button" type="button" onClick={openEditor}><Pencil size={15} />{lt('Редактировать расположение', 'Edit layout')}</button>
      <button className="button" type="button" disabled={busy} onClick={() => { void change(async () => {
        const layout = await window.lumen.importFullscreenLayout()
        if (layout) saveFullscreenLayout(layout)
      }) }}><Upload size={15} />{lt('Импортировать', 'Import')}</button>
      {current && <>
        <button className="button" type="button" disabled={busy} onClick={() => { void change(() =>
          saveFullscreenLayout({ name: current.name.slice(0, 52) + lt(' — копия', ' — copy'), design: current.design })) }}>
          <Copy size={15} />{lt('Дублировать', 'Duplicate')}</button>
        <button className="button" type="button" disabled={busy} onClick={() => { void change(async () => {
          await window.lumen.exportFullscreenLayout(current)
        }) }}><Download size={15} />{lt('Экспортировать', 'Export')}</button>
        <button className="button" type="button" disabled={busy} onClick={() => {
          if (window.confirm(lt('Удалить компоновку «', 'Delete layout “') + current.name + lt('»?', '”?'))) {
            void change(() => deleteFullscreenLayout(current.id))
          }
        }}><Trash2 size={15} />{lt('Удалить', 'Delete')}</button>
        <form className="layout-library-rename" key={current.id} onSubmit={event => {
          event.preventDefault()
          const name = new FormData(event.currentTarget).get('name')
          if (typeof name === 'string') void change(() => saveFullscreenLayout({ name, design: current.design }, current.id))
        }}>
          <input className="select" name="name" aria-label={lt('Название компоновки', 'Layout name')} defaultValue={current.name}
            maxLength={64} required />
          <button className="button" type="submit" disabled={busy}>{lt('Переименовать', 'Rename')}</button>
        </form>
      </>}
    </div>
    {message && <p role="alert">{message}</p>}
  </section>
}
