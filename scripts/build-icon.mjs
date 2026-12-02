import { deflateSync } from 'node:zlib'
import { writeFile } from 'node:fs/promises'

const sizes = [16, 24, 32, 48, 64, 128, 256]
const clamp = value => Math.max(0, Math.min(255, Math.round(value)))
const mix = (a, b, t) => a.map((value, index) => value * (1 - t) + b[index] * t)
const edgeStops = [[0, [69, 8, 116]], [.23, [49, 14, 83]], [.49, [181, 43, 255]], [.72, [54, 13, 89]], [.88, [145, 29, 238]], [1, [54, 8, 91]]]

function edgeColor(t) {
  for (let index = 1; index < edgeStops.length; index++) {
    if (t <= edgeStops[index][0]) {
      const [leftAt, left] = edgeStops[index - 1]
      const [rightAt, right] = edgeStops[index]
      return mix(left, right, (t - leftAt) / (rightAt - leftAt))
    }
  }
  return edgeStops.at(-1)[1]
}

function png(size) {
  const scale = 1024 / size
  const pixels = Buffer.alloc((size * 4 + 1) * size)
  const samples = 4
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1)
    for (let x = 0; x < size; x++) {
      let rgb = [0, 0, 0]
      for (let sy = 0; sy < samples; sy++) for (let sx = 0; sx < samples; sx++) {
        const px = (x + (sx + .5) / samples) * scale
        const py = (y + (sy + .5) / samples) * scale
        const half = 470, radius = 244
        const qx = Math.abs(px - 512) - (half - radius)
        const qy = Math.abs(py - 512) - (half - radius)
        const distance = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius
        const glow = Math.exp(-(((px - 512) / 175) ** 2 + ((py - 492) / 195) ** 2) * 1.35)
        let color = [Math.min(83, 8 + 129 * glow), Math.min(23, 5 + 31 * glow), Math.min(134, 13 + 245 * glow)]
        const coverage = Math.max(0, Math.min(1, 2.5 - Math.abs(distance)))
        if (coverage) {
          const t = Math.max(0, Math.min(1, (px + py) / 2048))
          color = mix(color, edgeColor(t), coverage)
        }
        rgb = rgb.map((channel, index) => channel + color[index] / (samples * samples))
      }
      const offset = row + 1 + x * 4
      pixels[offset] = clamp(rgb[0]); pixels[offset + 1] = clamp(rgb[1]); pixels[offset + 2] = clamp(rgb[2]); pixels[offset + 3] = 255
    }
  }
  const chunk = (name, data) => {
    const type = Buffer.from(name)
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length)
    const crcData = Buffer.concat([type, data])
    let crc = 0xffffffff
    for (const byte of crcData) {
      crc ^= byte
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
    }
    const checksum = Buffer.alloc(4); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0)
    return Buffer.concat([length, crcData, checksum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))])
}

const images = sizes.map(size => png(size))
const directory = Buffer.alloc(6 + sizes.length * 16)
directory.writeUInt16LE(0, 0); directory.writeUInt16LE(1, 2); directory.writeUInt16LE(sizes.length, 4)
let offset = directory.length
images.forEach((image, index) => {
  const entry = 6 + index * 16
  const size = sizes[index]
  directory[entry] = size === 256 ? 0 : size
  directory[entry + 1] = size === 256 ? 0 : size
  directory.writeUInt16LE(1, entry + 4); directory.writeUInt16LE(32, entry + 6)
  directory.writeUInt32LE(image.length, entry + 8); directory.writeUInt32LE(offset, entry + 12)
  offset += image.length
})
await writeFile('build/lumen.ico', Buffer.concat([directory, ...images]))
