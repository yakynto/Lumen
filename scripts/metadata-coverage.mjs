// Opt-in network check. Only catalog metadata and match states are printed. No audio or lyrics are written.
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const { outputFiles } = await build({ stdin: { contents: `
  export * from './src/metadata/providers'
  export * from './src/metadata/MetadataService'
  export * from './src/types/metadata'
  export * from './src/lyrics/LyricsService'
  export * from './src/lyrics/LyricsProviderManager'
  export * from './src/lyrics/LrclibProvider'
  export * from './src/lyrics/MusicBrainzRecording'
  export * from './src/lyrics/OpenHymnalProvider'
  export * from './src/lyrics/WikisourceLyricsProvider'
  export * from './src/database/database'
  export * from './src/types/lyrics'
`, resolveDir: process.cwd() }, platform: 'node', format: 'cjs', bundle: true, write: false })
const dir = await mkdtemp(join(tmpdir(), 'lumen-metadata-'))
const modulePath = join(dir, 'coverage.cjs')
await writeFile(modulePath, outputFiles[0].text)
const lumen = createRequire(import.meta.url)(modulePath)
await unlink(modulePath)
await rmdir(dir)
const db = lumen.openDatabase(':memory:')
const request = lumen.meteredRequest(fetch)
const version = createRequire(import.meta.url)('../package.json').version
const sources = [lumen.MusicBrainzMetadata, lumen.LrclibMetadata, lumen.ITunesMetadata, lumen.WikidataMetadata]
  .map(Source => new Source(request, version))
const metadata = new lumen.MetadataService(db, sources, () => lumen.metadataDefaults)
const manager = new lumen.LyricsProviderManager(db, [new lumen.LrclibProvider(request, version,
  new lumen.MusicBrainzRecording(request, version)), new lumen.OpenHymnalProvider(request, version),
  new lumen.WikisourceLyricsProvider(request, version)])
const before = new lumen.LyricsService(db, manager)
const after = new lumen.LyricsService(db, manager, Date.now, track => metadata.forLyrics(track))
// Public SoundCloud page fields. The comparison uses the same fixed input on both passes.
const samples = [
  [184932627,'Cover Radiohead - Creep by Jeremy Verjans  version 2015','gotha82',253070,null,null,'radiohead','gotha82/jeremy-cover-creep-version-2015'],
  [702134602,'nirvana - come as you are (slowed + reverb)','angel',247194,'nirvana','QZF8N2020627','Repost','water777/nirvana-come-as-you-are-slowed-reverb'],
  [1222630981,'radiohead all i need','babypinkbehelit',264173,null,null,'Indie','mazziedstar/radiohead-all-i-need'],
  [2112685773,'Спокойная ночь','Кино',392145,null,null,null,'kino-119988254/spokojnaya-noch'],
  [258954379,'Heart-Shaped Box','Nirvana',281206,'Nirvana','USGF19960703','Rock','nirvana/heart-shaped-box'],
  [2220195149,'Слава КПСС х тёмный принц - Пески времени','Русская Рэп-Сцена',139571,'Русская Рэп-Сцена',null,'Hip-hop & Rap','rusyarapscene/slava-kpss-kh-temnyi-prints-peski-vremeni-20'],
  [2403525507,'RUSSIAN BE MAD','Anonymous Ember Archive',127291,'Anonymous Ember, гоблин младший',null,'','anonymousember525252/russian-be-mad'],
  [1767393186,'Freaks (Muffled & Slowed) - Instrumental','but are you ok?',205937,'but are you ok?','AUBEC2186774','Alternative Rock','butareyou_ok/freaks-muffled-slowed'],
  // Controlled re-upload scenarios, not measurements from actual accounts.
  [1,'Radiohead — Creep','Archive',238000],
  [2,'Кино - Группа крови','Архив',285000],
  [3,'Alison (Slowdive)','Collection',231000],
  [4,'Radiohead - Creep (Sped Up)','Archive',200000],
  [5,'Lana Del Rey - Summertime Sadness (Cedric Gervais Remix)','Collection',213000],
  [6,'✦ Queen — Bohemian Rhapsody ✦','Archive',355000],
]
for (const [id,title,artist,durationMs,artistCredit,isrc,genre,path] of samples) {
  const track = {providerId:'soundcloud', trackId:String(id), title, artist, durationMs, album:null, artwork:null,
    metadata:{artistCredit, isrc, genre, permalink:path ? 'https://soundcloud.com/' + path : null}}
  const status = async service => (await service.lookup(track, durationMs, false, lumen.lyricsDefaults)).match.status
  const baseline = await status(before)
  const start = Date.now()
  await metadata.enqueue(track,'manual')
  const { current, candidates, failed } = metadata.details(track)
  const ms = Date.now()-start
  const refined = current ? await status(after) : baseline
  console.log(JSON.stringify({id, title, baseline, refined, artist: current?.artist, song: current?.title,
    confidence: candidates[0]?.confidence, ids:current?.ids, failed, ms}))
}
metadata.close()
db.close()
