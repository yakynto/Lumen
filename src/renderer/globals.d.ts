import type { DesktopAPI } from '../types/desktop'
import type { OverlayViewAPI } from '../types/overlay'
declare global {
  interface Window { readonly lumen: DesktopAPI; readonly lumenOverlay: OverlayViewAPI }
}
