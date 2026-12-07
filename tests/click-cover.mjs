export async function clickCover(contents, selector) {
  const point = await contents.executeJavaScript(`(() => {
    const cover = document.querySelector(${JSON.stringify(selector)})
    cover.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
    const rect = cover.getBoundingClientRect()
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
  })()`)
  contents.debugger.attach('1.3')
  try {
    await contents.debugger.sendCommand('Input.dispatchMouseEvent', { ...point, type: 'mouseMoved' })
    for (const type of ['mousePressed', 'mouseReleased']) {
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', { ...point, type, button: 'left', clickCount: 1 })
    }
  } finally {
    contents.debugger.detach()
  }
}
