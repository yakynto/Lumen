import { overlayURL } from '../types/overlay'

export const entryURL = 'lumen://app/index.html'
export const csp = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'",
  "img-src 'self' https://*.sndcdn.com", "connect-src 'none'", "frame-src lumen://widget", "frame-ancestors 'none'",
  "media-src 'self'",
  "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join('; ')
export const overlayCsp = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "img-src 'self' data:",
  "frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join('; ')

export const widgetCsp = [
  "default-src 'none'", "script-src 'self' https://w.soundcloud.com/player/api.js",
  "style-src 'self'", "frame-src https://w.soundcloud.com/player/", "frame-ancestors lumen://app",
  "base-uri 'none'", "form-action 'none'", "object-src 'none'",
].join('; ')

export function assetPath(requestURL: string): string | null {
  const url = new URL(requestURL)
  if (url.protocol !== 'lumen:' || (url.host !== 'app' && url.host !== 'overlay') || url.username || url.password
    || url.search || url.hash) return null
  if (url.href === overlayURL) return 'overlay.html'
  if (url.href === entryURL) return 'index.html'
  return /^\/assets\/[\w.-]+\.(?:js|css|woff2|webp|jpg|png)$/.test(url.pathname) ? url.pathname.slice(1) : null
}

export function artworkHash(requestURL: string): string | undefined {
  const url = new URL(requestURL)
  if (url.protocol !== 'lumen:' || (url.host !== 'app' && url.host !== 'overlay') || url.username || url.password
    || url.search || url.hash) return
  return /^\/artwork\/([a-f0-9]{64})$/.exec(url.pathname)?.[1]
}

export function assertRequest(isMainFrame: boolean, url: string | undefined, args: unknown[], length = 0): void {
  if (!isMainFrame || url !== entryURL || args.length !== length) throw new Error('Invalid desktop request')
}
