import { spawn } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { constants, setPriority } from 'node:os'
import { dirname } from 'node:path'
import type { LyricsProvider } from '../lyrics/LyricsProvider'
import { parseRecognitionOutput, type Transcription, type VoiceWindow } from '../lyrics/recognitionOutput'

interface WhisperInput {
  executable: string
  model: string
  vad: string
  wav: string
  output: string
  threads: number
  gpu: boolean
  fast: boolean
  language: 'auto' | 'ru' | 'en'
  durationMs: number
  signal: AbortSignal
  progress(percent: number): void
}

export class WhisperLyricsProvider implements LyricsProvider<WhisperInput, Transcription> {
  readonly id = 'whisper.cpp'
  readonly name = 'Whisper.cpp'

  async find(input: WhisperInput) {
    const signal = AbortSignal.any([input.signal, AbortSignal.timeout(30 * 60_000)])
    signal.throwIfAborted()
    const args = ['-m', input.model, '-f', input.wav, '-vm', input.vad, '--vad', '-vt', '0.35',
      '-vspd', '180', '-vsd', '300', '-vp', '80', '-l', input.language, '-ojf', '-of', input.output,
      '-t', String(input.threads), '-pp', '-sns', '-mc', '0', '-nth', '0.50', '-ml', '100', '-sow',
      '-bs', input.fast ? '2' : '5', '-bo', input.fast ? '2' : '5']
    if (!input.gpu) args.push('-ng')
    let usedGpu = false
    let empty = false
    let languageProbability: number | undefined
    const voice: VoiceWindow[] = []
    await new Promise<void>((resolve, reject) => {
      const child = spawn(input.executable, args, { cwd: dirname(input.executable), windowsHide: true, signal,
        stdio: ['ignore', 'ignore', 'pipe'] })
      if (child.pid && process.platform === 'win32') {
        try { setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL) } catch { /* The process may already have exited. */ }
      }
      let error: Error | undefined, rest = ''
      child.once('error', value => { error = value })
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        const lines = (rest + chunk).split(/\r?\n/)
        rest = lines.pop()!.slice(-1000)
        for (const line of lines) {
          if (/using CUDA\d+ backend/i.test(line)) usedGpu = true
          if (/no speech (?:segments|found|detected)/i.test(line)) empty = true
          const language = /auto-detected language: \w+ \(p = ([\d.]+)\)/.exec(line)
          if (language) languageProbability = Number(language[1])
          const window = /VAD segment \d+: start = ([\d.]+), end = ([\d.]+)/.exec(line)
          if (window) voice.push({ startMs: Math.round(Number(window[1]) * 1000), endMs: Math.round(Number(window[2]) * 1000) })
          const progress = /progress\s*=\s*(\d{1,3})%/.exec(line)
          if (progress) input.progress(Math.min(100, Number(progress[1])))
        }
      })
      child.once('close', code => {
        if (error) reject(error)
        else if (input.gpu && !usedGpu) reject(new Error('GPU unavailable'))
        else if (code === 0 || empty) resolve()
        else reject(new Error(`Whisper exited with code ${code}`))
      })
    })
    signal.throwIfAborted()
    const output = input.output + '.json'
    const size = (await stat(output).catch(() => null))?.size
    if ((size === undefined && empty) || (input.language === 'auto' && languageProbability !== undefined && languageProbability < 0.55)) {
      return parseRecognitionOutput({ transcription: [] }, input.durationMs)
    }
    if (size === undefined || size > 16 * 1024 * 1024) throw new Error('Invalid Whisper output')
    return parseRecognitionOutput(JSON.parse(await readFile(output, 'utf8')), input.durationMs, voice)
  }
}
