import { setTimeout as delay } from 'node:timers/promises'

// Windows can still deliver a previous resize (including the fullscreen restore)
// after setContentSize returns. Reconcile against the actual renderer viewport.
export async function resizeWindow(win, width, height) {
  let viewport
  for (let attempt = 0; attempt < 4; attempt++) {
    win.setContentSize(width, height)
    for (let poll = 0; poll < 8; poll++) {
      await delay(50)
      viewport = await win.webContents.executeJavaScript('[innerWidth,innerHeight]')
      if (viewport[0] === width && viewport[1] === height) return
    }
  }
  throw new Error('Requested viewport ' + [width, height] + ', renderer ' + viewport +
    ', native content ' + win.getContentSize() + ', zoom ' + win.webContents.getZoomFactor())
}
