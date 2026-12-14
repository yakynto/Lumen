import { ThemeMediaStore } from './ThemeMediaStore'
import { nativeImage } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { customThemeId, normalizedThemeImageLimit, palettePhotoSource, parseThemeDraft, themeColor, themePhotoLimit, themeSampleSide,
  type CustomTheme, type ThemeImage } from '../types/customTheme'
import { interfacePalette, storedPhotoPalette } from '../themes/photoPalette'
import { analyzePhoto } from '../themes/photoAnalysis'

export const themeArchiveLimit = Math.ceil(normalizedThemeImageLimit / 3) * 4 + 16_384

function colorSample(value: unknown): ThemeImage['inverted'] {
  const sample = value as Partial<ThemeImage['inverted']> | null
  if (!sample || typeof sample.dominant !== 'string' || !themeColor.test(sample.dominant) ||
      typeof sample.lightness !== 'number' || !Number.isInteger(sample.lightness) ||
      sample.lightness < 0 || sample.lightness > 100) throw new Error('Invalid theme color sample')
  return { dominant: sample.dominant.toLowerCase(), lightness: sample.lightness }
}

function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 12 || bytes.readUInt16BE(0) !== 0xffd8) return null
  for (let offset = 2; offset + 8 < bytes.length;) {
    if (bytes[offset++] !== 0xff) break
    while (bytes[offset] === 0xff) offset++
    if (offset + 7 >= bytes.length) break
    const marker = bytes[offset++]!
    const length = bytes.readUInt16BE(offset)
    if (marker === 0xda || length < 2 || offset + length > bytes.length) break
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (length < 8) break
      return { height: bytes.readUInt16BE(offset + 3), width: bytes.readUInt16BE(offset + 5) }
    }
    offset += length
  }
  return null
}

type StagedImage = ThemeImage & { photo: Buffer; thumbnail: Buffer }

export class CustomThemes {
  private readonly staged = new Map<string, StagedImage>()
  private readonly themes = new Map<string, CustomTheme>()

  readonly media: ThemeMediaStore
  constructor(private readonly db: DatabaseSync, private readonly directory: string) {
    this.media = new ThemeMediaStore(join(directory, 'media'), () => this.list().flatMap(theme => theme.video ?? []))
    for (const row of db.prepare('SELECT value FROM custom_themes ORDER BY rowid').all()) {
      try {
        const theme = JSON.parse(String(row.value)) as CustomTheme
        if (!customThemeId.test(theme.id) || !themeColor.test(theme.dominant)) continue
        const { id } = theme
        const draft = parseThemeDraft(theme)
        const lightness = theme.lightness
        const inverse = theme.inverted
        const validInverse = inverse && themeColor.test(inverse.dominant) &&
          Number.isInteger(inverse.lightness) && inverse.lightness >= 0 && inverse.lightness <= 100
        const refreshed = !validInverse || lightness === undefined ? this.analyzeSaved(draft.imageHash) : undefined
        const analysis = typeof lightness === 'number' && Number.isInteger(lightness) && lightness >= 0 && lightness <= 100
          ? { dominant: theme.dominant, lightness } : refreshed
        const dominant = analysis?.dominant ?? theme.dominant
        const inverted = validInverse ? inverse : refreshed?.inverted
        const loaded = { ...draft, id, dominant, ...(analysis ? { lightness: analysis.lightness } : {}),
          ...(inverted ? { inverted } : {}) }
        const source = palettePhotoSource(loaded)
        const regenerate = (analysis && lightness === undefined && draft.colors?.mode !== 'manual' && !draft.accent) ||
          (!validInverse && source === inverted)
        const palette = (!regenerate && storedPhotoPalette(theme.palette)) ||
          interfacePalette(source.dominant, draft.accent, draft.colors, source.lightness)
        const resolved = { ...loaded, palette }
        if (refreshed) db.prepare('UPDATE custom_themes SET value=? WHERE id=?').run(JSON.stringify(resolved), id)
        this.themes.set(id, resolved)
      } catch { /* Leave malformed records in the profile and load the remaining themes. */ }
    }
  }

  list() { return [...this.themes.values()] }

  stage(raw: unknown, pixels: unknown): ThemeImage {
    if (!(raw instanceof Uint8Array) || raw.byteLength > normalizedThemeImageLimit ||
        !(pixels instanceof Uint8Array) || pixels.length < 4 || pixels.length % 4 !== 0 ||
        pixels.length > themeSampleSide ** 2 * 4) throw new Error('Invalid theme image')
    const bytes = Buffer.from(raw)
    const size = jpegSize(bytes)
    if (!size || !size.width || !size.height || Math.max(size.width, size.height) > themePhotoLimit) {
      throw new Error('Invalid theme image')
    }
    const hash = createHash('sha256').update(String(bytes.length) + ':').update(bytes).update(pixels).digest('hex')
    const cached = this.staged.get(hash) ?? this.list().find(theme => theme.imageHash === hash)
    if (cached?.lightness !== undefined && cached.inverted) {
      return { hash, dominant: cached.dominant, lightness: cached.lightness, inverted: cached.inverted }
    }
    const image = nativeImage.createFromBuffer(bytes)
    if (image.isEmpty()) throw new Error('Invalid theme image')
    const analysis = { ...analyzePhoto(pixels), inverted: analyzePhoto(pixels, true) }
    const dimension = size.width >= size.height ? 'width' : 'height'
    const thumbnail = image.resize({ [dimension]: Math.min(256, Math.max(size.width, size.height)), quality: 'good' }).toJPEG(82)
    this.staged.set(hash, { hash, ...analysis, photo: image.toJPEG(88), thumbnail })
    if (this.staged.size > 8) this.staged.delete(this.staged.keys().next().value!)
    return { hash, ...analysis }
  }

  save(id: unknown, raw: unknown, importedPalette?: CustomTheme['palette']): CustomTheme {
    const previous = id === null ? null : this.require(id)
    const draft = parseThemeDraft(raw)
    if (draft.video) this.media.verify(draft.video)
    const staged = this.staged.get(draft.imageHash)
    const saved = this.list().find(theme => theme.imageHash === draft.imageHash)
    const dominant = saved?.dominant ?? staged?.dominant
    const lightness = saved?.lightness ?? staged?.lightness
    const inverted = saved?.inverted ?? staged?.inverted
    if (!dominant) throw new Error('Unknown theme image')
    const metadata = { ...draft, id: previous?.id ?? 'custom-' + randomUUID(), dominant,
      ...(lightness === undefined ? {} : { lightness }), ...(inverted ? { inverted } : {}) }
    const source = palettePhotoSource(metadata)
    const theme = { ...metadata, palette: importedPalette ?? interfacePalette(source.dominant, draft.accent, draft.colors, source.lightness) }
    try {
      if (!saved && staged) {
        mkdirSync(this.directory, { recursive: true })
        this.writeImage(this.path(draft.imageHash, false), staged.photo)
        this.writeImage(this.path(draft.imageHash, true), staged.thumbnail)
      }
      this.db.prepare(`INSERT INTO custom_themes (id, value) VALUES (?, ?)
        ON CONFLICT(id) DO UPDATE SET value=excluded.value`).run(theme.id, JSON.stringify(theme))
    } catch (error) {
      if (!saved) this.removeUnusedImage(draft.imageHash)
      throw error
    }
    this.themes.set(theme.id, theme)
    if (theme.video) this.media.commit(theme.video.hash)
    if (previous?.video) this.media.removeUnused(previous.video.hash)
    this.staged.delete(theme.imageHash)
    if (previous && previous.imageHash !== theme.imageHash) this.removeUnusedImage(previous.imageHash)
    return theme
  }

  duplicate(id: unknown, name: unknown) {
    return this.save(null, { ...this.require(id), name })
  }

  async writeArchive(id: unknown, path: string) {
    const theme = this.require(id)
    const json = await this.exportArchive(id)
    if (theme.video) await this.media.writeArchive(path, json, theme.video)
    else await writeFile(path, json)
  }

  async exportArchive(id: unknown) {
    const theme = this.require(id)
    const { name, accent, photo, colors, imageHash } = theme
    const bytes = await readFile(this.path(imageHash, false))
    if (bytes.length > normalizedThemeImageLimit) throw new Error('Theme image is too large')
    const analysis = theme.lightness === undefined || !theme.inverted ? this.analyzeSaved(imageHash) : undefined
    const sample = { dominant: theme.dominant, lightness: theme.lightness ?? analysis?.lightness ?? 50 }
    return JSON.stringify({ format: 'lumen-theme', version: 1, settings: { name, accent, photo, colors, video: theme.video, solid: theme.solid },
      palette: theme.palette, sample, inverted: theme.inverted ?? analysis?.inverted ?? sample, image: bytes.toString('base64') })
  }

  importArchive(text: string, binary: boolean) {
    if (Buffer.byteLength(text) > themeArchiveLimit) throw new Error('Theme archive is too large')
    const value = JSON.parse(text) as { format?: unknown; version?: unknown; settings?: object; palette?: unknown;
      sample?: unknown; inverted?: unknown; image?: unknown } | null
    if (value?.format !== 'lumen-theme' || value.version !== 1 || typeof value.image !== 'string' ||
        !value.settings || typeof value.settings !== 'object' || Array.isArray(value.settings)) throw new Error('Invalid theme format')
    const bytes = Buffer.from(value.image, 'base64')
    const size = jpegSize(bytes)
    const palette = storedPhotoPalette(value.palette)
    if (!palette || bytes.length > normalizedThemeImageLimit || bytes.toString('base64') !== value.image ||
        !size || !size.width || !size.height || Math.max(size.width, size.height) > themePhotoLimit) throw new Error('Invalid theme archive')
    const sample = colorSample(value.sample), inverted = colorSample(value.inverted)
    const hash = createHash('sha256').update(bytes).update(JSON.stringify([sample, inverted])).digest('hex')
    const draft = parseThemeDraft({ ...value.settings, imageHash: hash })
    const image = nativeImage.createFromBuffer(bytes)
    if (image.isEmpty()) throw new Error('Invalid theme image')
    const dimension = size.width >= size.height ? 'width' : 'height'
    const thumbnail = image.resize({ [dimension]: Math.min(256, Math.max(size.width, size.height)), quality: 'good' }).toJPEG(82)
    this.staged.set(hash, { hash, ...sample, inverted, photo: bytes, thumbnail })
    if (!!draft.video !== binary) { this.staged.delete(hash); throw new Error('Invalid theme media') }
    if (draft.video) return { pending: draft }
    try { return this.save(null, draft, palette) }
    finally { this.staged.delete(hash) }
  }

  delete(id: unknown) {
    const theme = this.require(id)
    this.db.prepare('DELETE FROM custom_themes WHERE id=?').run(theme.id)
    this.themes.delete(theme.id)
    if (theme.video) this.media.removeUnused(theme.video.hash)
    this.removeUnusedImage(theme.imageHash)
  }

  async image(url: string): Promise<Buffer | null> {
    const match = /^lumen:\/\/app\/theme-image\/([a-f0-9]{64})(-thumb)?\.jpg$/.exec(url)
    if (!match) return null
    const hash = match[1]!, thumbnail = Boolean(match[2])
    const pending = this.staged.get(hash)
    if (pending) return thumbnail ? pending.thumbnail : pending.photo
    if (!this.list().some(theme => theme.imageHash === hash)) return null
    try { return await readFile(this.path(hash, thumbnail)) } catch { return null }
  }

  private require(id: unknown): CustomTheme {
    const theme = typeof id === 'string' && customThemeId.test(id) ? this.themes.get(id) : undefined
    if (!theme) throw new Error('Unknown custom theme')
    return theme
  }

  private analyzeSaved(hash: string) {
    try {
      const bytes = readFileSync(this.path(hash, true))
      const image = nativeImage.createFromBuffer(bytes)
      if (image.isEmpty()) return
      const pixels = image.resize({ width: themeSampleSide, height: themeSampleSide }).toBitmap()
      // Electron bitmaps on Windows are BGRA. Samples from the renderer are already RGBA.
      for (let i = 0; i < pixels.length; i += 4) [pixels[i], pixels[i + 2]] = [pixels[i + 2]!, pixels[i]!]
      return { ...analyzePhoto(pixels), inverted: analyzePhoto(pixels, true) }
    } catch { return undefined }
  }

  private path(hash: string, thumbnail: boolean) {
    return join(this.directory, hash + (thumbnail ? '-thumb' : '') + '.jpg')
  }

  private writeImage(path: string, bytes: Buffer) {
    const temporary = path + '.' + randomUUID()
    try {
      writeFileSync(temporary, bytes, { flag: 'wx' })
      renameSync(temporary, path)
    } finally { this.unlink(temporary) }
  }

  private unlink(path: string) {
    try { unlinkSync(path) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Theme image cleanup:', error)
    }
  }

  private removeUnusedImage(hash: string) {
    if (this.list().some(theme => theme.imageHash === hash)) return
    this.unlink(this.path(hash, false))
    this.unlink(this.path(hash, true))
  }
}
