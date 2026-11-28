export const entryURL = 'lumen://app/index.html'
export const csp = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'",
  "img-src 'self'", "connect-src 'none'", "frame-src 'none'", "frame-ancestors 'none'",
  "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join('; ')

export function assetPath(requestURL: string): string | null {
  const url = new URL(requestURL)
  if (url.protocol !== 'lumen:' || url.host !== 'app' || url.username || url.password
    || url.search || url.hash) return null
  if (url.pathname === '/index.html') return 'index.html'
  return /^\/assets\/[\w.-]+\.(?:js|css|woff2)$/.test(url.pathname) ? url.pathname.slice(1) : null
}

export function assertRequest(isMainFrame: boolean, url: string | undefined, args: unknown[]): void {
  if (!isMainFrame || url !== entryURL || args.length !== 0) throw new Error('Invalid desktop request')
}
