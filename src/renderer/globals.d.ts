import type { DesktopAPI } from '../types/desktop'
declare global {
  interface Window { readonly lumen: DesktopAPI }
}
