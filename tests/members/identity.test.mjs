import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import sharp from 'sharp'
import identity from '../../members/art/identity.cjs'
import { wordmark } from '../../members/art/wordmark.cjs'

const read = (file) => readFileSync('public/' + file)
const { symbol, designs } = identity

test('The site, print artwork and badge wordmark share the same master', () => {
  const logo = read('images/identity/mark.svg').toString()
  assert.ok(logo.includes(symbol()))
  assert.doesNotMatch(logo, /prefers-color-scheme/)
  assert.ok(read('images/identity/wordmark.svg').includes(wordmark(0, 0, 42)))
  assert.ok(read('images/identity/engraving.svg').includes(symbol('engraved', '#667e98')))
  assert.ok(read('favicon.svg').includes(symbol('small')))
  assert.equal(designs.engraved.radius, designs.standard.radius)
  assert.deepEqual(designs.standard.strokes.map((s) => s.angle), [0, 120, 240])
  for (const { angle, path } of designs.standard.strokes)
    assert.ok(designs.engraved.strokes.some((s) => s.angle === angle && s.path === path && s.scale === 1))
  assert.equal((wordmark(0, 0, 42).match(/<path /g) || []).length, 5)
})

test('All three open curves have clear margins at print size', async () => {
  for (const file of ['images/identity/mark.svg', 'images/identity/engraving.svg', 'favicon.svg']) {
    const { data, info } = await sharp(read(file)).resize(420).extractChannel('alpha').raw()
      .toBuffer({ resolveWithObject: true })
    const { width, height } = info
    for (let i = 0; i < width; i++) {
      assert.equal(data[i] + data[(height - 1) * width + i], 0)
      assert.equal(data[width * i] + data[width * i + width - 1], 0)
    }
  }
})

test('All favicon sizes decode with transparent corners and a gold centre', async () => {
  const ico = read('favicon.ico')
  assert.equal(ico.readUInt16LE(2), 1)
  assert.equal(ico.readUInt16LE(4), 3)
  for (const [i, size] of [16, 32, 48].entries()) {
    const start = 6 + 16 * i
    const offset = ico.readUInt32LE(start + 12)
    const length = ico.readUInt32LE(start + 8)
    const image = sharp(ico.subarray(offset, offset + length))
    const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    assert.deepEqual([info.width, info.height], [size, size])
    assert.equal(data[3], 0)
    const center = 2 * size * (size + 1)
    assert.ok(data[center] > data[center + 2] && data[center + 3] > 200)
  }
  for (const [file, size] of [['apple-touch-icon.png', 180], ['images/identity/avatar.png', 1024]]) {
    const info = await sharp(read(file)).metadata()
    assert.deepEqual([info.width, info.height], [size, size])
  }
})
