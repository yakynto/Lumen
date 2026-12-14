import { useState } from 'react'
import { locale } from '../renderer/language'
import { useLyricsRecognition } from '../store/useLyricsRecognition'
import { recognitionModes, type RecognitionAsset, type RecognitionSettings } from '../types/lyricsRecognition'

export const rt = (russian: string, english: string) => locale() === 'en' ? english : russian
export const recognitionModeName = {
  fast: () => rt('Быстрый', 'Fast'), standard: () => rt('Стандартный', 'Standard'), accurate: () => rt('Точный', 'Accurate'),
}
const assetName = { fast: 'Whisper Base', standard: 'Whisper Small', accurate: 'Whisper Medium', vad: 'Silero VAD', cuda: 'NVIDIA CUDA 12.4' }
const mb = (bytes: number) => new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(bytes / 1e6) + rt(' МБ', ' MB')

export function LyricsRecognitionSettings() {
  const state = useLyricsRecognition()
  const [message, setMessage] = useState('')
  const [setting, setSetting] = useState(false)
  if (!state) return <p>{rt('Загрузка…', 'Loading…')}</p>
  const { settings, available, gpuAvailable, download, job } = state
  const active = job?.phase === 'preparing' || job?.phase === 'recognizing' || job?.phase === 'cancelling'
  const disabled = !available || setting
  async function configure(patch: Partial<RecognitionSettings>) {
    setSetting(true)
    setMessage('')
    try { await window.lumen.lyricsRecognition.configure({ ...settings, ...patch }) }
    catch { setMessage(rt('Не удалось сохранить настройки.', 'Could not save settings.')) }
    finally { setSetting(false) }
  }
  async function updateAsset(id: RecognitionAsset, ready: boolean) {
    setMessage('')
    try { await window.lumen.lyricsRecognition.asset(id, ready ? 'delete' : 'download') }
    catch { setMessage(rt('Не удалось изменить файлы модели. Проверьте подключение и свободное место.',
      'Could not update the model files. Check your connection and free disk space.')) }
  }
  return <div className="lyrics-recognition-settings">
    <p>{rt('Аудиофайлы обрабатываются на этом компьютере. Для распознавания нужны Silero VAD и модель выбранного режима.',
      'Audio stays on this computer. Recognition requires Silero VAD and the model for the selected mode.')}</p>
    {!available && <p role="status">{rt('Нативный движок доступен в сборке Windows x64.', 'The native engine is available in the Windows x64 build.')}</p>}
    <label className="settings-row"><span>{rt('Разрешить локальное распознавание', 'Enable local recognition')}</span>
      <input type="checkbox" checked={settings.enabled} disabled={disabled} onChange={event => { void configure({ enabled: event.target.checked }) }} /></label>
    <label className="settings-row"><span>{rt('Режим качества', 'Quality mode')}</span>
      <select className="select" value={settings.mode} disabled={disabled} onChange={event => {
        const mode = recognitionModes.find(item => item === event.target.value)
        if (mode) void configure({ mode })
      }}>{recognitionModes.map(mode => <option key={mode} value={mode}>{recognitionModeName[mode]()}</option>)}</select></label>
    <label className="settings-row"><span>{rt('Устройство', 'Device')}</span>
      <select className="select" value={settings.device} disabled={disabled} onChange={event => {
        void configure({ device: event.target.value === 'gpu' ? 'gpu' : 'cpu' })
      }}><option value="cpu">CPU</option><option value="gpu" disabled={!gpuAvailable}>GPU (NVIDIA CUDA)</option></select></label>
    <label className="settings-row"><span>{rt('Язык вокала', 'Vocal language')}</span>
      <select className="select" value={settings.language} disabled={disabled} onChange={event => {
        const language = event.target.value
        if (language === 'auto' || language === 'ru' || language === 'en') void configure({ language })
      }}>
        <option value="auto">{rt('Авто · все языки модели', 'Auto · all model languages')}</option>
        <option value="ru">{rt('Русский', 'Russian')}</option>
        <option value="en">{rt('Английский', 'English')}</option>
      </select></label>
    <label className="settings-row"><span>{rt('Лимит потоков CPU', 'CPU thread limit')}</span>
      <select className="select" value={settings.threads} disabled={disabled} onChange={event => {
        void configure({ threads: Number(event.target.value) })
      }}>{Array.from({ length: state.maxThreads }, (_, i) => <option key={i + 1}>{i + 1}</option>)}</select></label>
    <label className="settings-row"><span>{rt('Проверять выделение голоса из центра стерео (точный режим)',
      'Try stereo center extraction (Accurate mode)')}</span>
      <input type="checkbox" checked={settings.isolate} disabled={disabled} onChange={event => { void configure({ isolate: event.target.checked }) }} /></label>
    <h3>{rt('Модели и компоненты', 'Models and components')}</h3>
    {state.models.map(({ id, ready, bytes }) => <div className="settings-row" key={id}>
      <span>{assetName[id]} · {mb(bytes)}{ready && rt(' · загружено', ' · downloaded')}</span>
      <button type="button" className="button" disabled={disabled || !!download || (ready && active) || (!ready && id === 'cuda' && !gpuAvailable)}
        onClick={() => {
          if (!ready && id === 'cuda' && !window.confirm(rt('Загрузить пакет NVIDIA CUDA из релиза whisper.cpp? При его использовании действуют условия лицензии NVIDIA CUDA.',
            'Download the NVIDIA CUDA package from the whisper.cpp release? Use is subject to the NVIDIA CUDA license.'))) return
          void updateAsset(id, ready)
        }}>{ready ? rt('Удалить', 'Remove') : rt('Загрузить', 'Download')}</button>
      {download?.asset === id && <progress max={bytes} value={download.received} aria-label={assetName[id]} />}
    </div>)}
    {download && <button className="button" type="button" onClick={() => { void window.lumen.lyricsRecognition.cancelDownload() }}>
      {rt('Отменить загрузку', 'Cancel download')}</button>}
    {active && <div className="settings-row"><span>{rt('Идёт распознавание', 'Recognition in progress')}</span>
      <progress max={100} value={job.progress ?? undefined} aria-label={rt('Ход распознавания', 'Recognition progress')} />
      <button className="button" type="button" onClick={() => { void window.lumen.lyricsRecognition.cancel() }}>{rt('Отменить', 'Cancel')}</button></div>}
    {message && <p role="status">{message}</p>}
  </div>
}
