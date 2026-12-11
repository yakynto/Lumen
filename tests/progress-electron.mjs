import assert from 'node:assert/strict'

export async function checkMovingProgress(read, selector, fill = '--range-fill') {
  const frames = await read(`new Promise(resolve => {
    const slider = document.querySelector(${JSON.stringify(selector)})
    const frames = []
    function sample() {
      frames.push({ position: slider.valueAsNumber, duration: Number(slider.max),
        fill: parseFloat(slider.style.getPropertyValue(${JSON.stringify(fill)})) })
      if (frames.length < 8) requestAnimationFrame(sample)
      else resolve(frames)
    }
    requestAnimationFrame(sample)
  })`)
  assert.ok(new Set(frames.map(frame => frame.position)).size >= 4, 'Progress advances between playback samples')
  assert.ok(frames.every(({ position, duration, fill }) => Math.abs(fill - position / duration * 100) < .001),
    'The fill and slider show the same position')
}
