/* Test-only stand-in for the documented Widget API in the unprivileged wrapper. */
const widgets = new WeakMap()
window.SC = { Widget: Object.assign(frame => {
  if (widgets.has(frame)) return widgets.get(frame)
  const listeners = new Map()
  let link = new URL(frame.src).searchParams.get('url')
  let timer
  let position = 0
  let index = 0
  const sound = url => url.endsWith('/statistics') ? ({
    id: 91, title: 'Statistics SoundCloud', user: { username: 'Forss' }, duration: 4000,
    artwork_url: null, permalink_url: url, genre: 'Ambient',
  }) : url.endsWith('/liked-first') || url.endsWith('/liked-second') ? ({
    id: url.endsWith('/liked-first') ? 81 : 82,
    title: url.endsWith('/liked-first') ? 'Liked First' : 'Liked Second',
    user: { username: 'Forss' }, duration: 60_000, artwork_url: null, permalink_url: url,
  }) : ({
    id: url.endsWith('/second') ? 2 : url.endsWith('/catalog-test') ? 30 :
      url.includes('/chart-track-') ? 40 + Number(url.split('-').at(-1)) : 1,
    title: url.endsWith('/second') ? 'Second' : url.endsWith('/catalog-test') ? 'Catalog test' : 'Flickermood',
    user: { username: 'Forss' }, duration: 60_000, artwork_url: null, permalink_url: url,
  })
  const emit = name => listeners.get(name)?.({ currentPosition: position })
  const collection = () => {
    if (!link.includes('/sets/')) return [sound(link)]
    const tracks = [sound('https://soundcloud.com/forss/flickermood'), sound('https://soundcloud.com/forss/second')]
    if (link.endsWith('/sets/report')) {
      for (const id of [71, 72]) {
        const track = { ...sound('https://soundcloud.com/forss/retry-' + id), id, title: 'Retry ' + id }
        tracks.push(window.fixturePlaylistRetry ? track : { ...track, permalink_url: null })
      }
      tracks.push({ ...sound('https://soundcloud.com/forss/blocked'), id: 73, title: 'Blocked track',
        artwork_url: 'https://i1.sndcdn.com/blocked.jpg', policy: 'BLOCK' })
    }
    return tracks
  }
  setTimeout(() => emit(link.endsWith('/chart-track-6') ? 'ERROR' : 'READY'), 30)
  const widget = {
    bind: (name, cb) => listeners.set(name, cb), unbind: name => listeners.delete(name),
    load(url, options) { link = url; position = 0; index = options.start_track ?? 0; setTimeout(options.callback, 10) },
    getCurrentSound(cb) { cb(collection()[index]) },
    getSounds(cb) { cb(collection().map((track, i) => i === 1 ? { id: track.id } : track)) },
    getDuration(cb) { cb(collection()[index].duration) }, isPaused(cb) { cb(!timer) },
    play() {
      if (!timer) {
        let last = performance.now()
        timer = setInterval(() => {
          const now = performance.now()
          const duration = collection()[index].duration
          position = Math.min(duration, position + (duration === 4000 ? now - last : 100))
          last = now
          emit('PLAY_PROGRESS')
          if (position >= duration) { this.pause(); emit('FINISH') }
        }, 100)
      }
      emit('PLAY')
    },
    pause() { clearInterval(timer); timer = undefined; emit('PAUSE') },
    seekTo(ms) { position = ms; emit('SEEK') }, setVolume(value) { window.testVolume = value },
  }
  widgets.set(frame, widget)
  return widget
}, { Events: Object.fromEntries(['READY','PLAY','PAUSE','FINISH','ERROR','PLAY_PROGRESS','SEEK'].map(key => [key,key])) }) }
