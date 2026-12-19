const ot = require('opentype.js')
const { navy, ochre, symbol } = require('./identity.cjs')
const font = ot.loadSync(require.resolve('@fontsource/brygada-1918/files/brygada-1918-latin-600-normal.woff'))
const letters = font.getPath('TMM', 49, 32.4, 34, { letterSpacing: -0.03 }).toPathData(3)

// Outlined lettering keeps downloaded SVGs independent of the installed fonts.
function wordmark(x, y, height, ink = navy, accent = ochre) {
  return `<g transform="translate(${x} ${y}) scale(${height / 42})">
    <g transform="translate(21 21)">${symbol('standard', ink, accent)}</g>
    <path d="${letters}" fill="${ink}"/>
  </g>`
}

module.exports = { wordmark }
