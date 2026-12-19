const { navy, ochre, symbol } = require('./identity.cjs')

// The two Ms share one stem. Keep these outlines identical in the SVG and PDF artwork.
const width = 137
const lettering = {
  x: 48.79,
  y: 8.6,
  scale: 0.79,
  paths: [
    'M1 0H31.5L32 8.7H30.2C29.4 3.2 27.3 2 22.8 2H19.2V26C19.2 29.5 20.5 29.8 24.4 30V31.5H8.5V30C12.8 29.8 13.6 29.5 13.6 26V2H10C5.4 2 3.3 3.2 2.5 8.7H.6Z',
    'M34 0H44.2L55.2 23.8L65.3 0H75.3L86.2 23.8L96.4 0H106.4V1.6C102.8 1.7 102 2.4 102.2 5.8L103.1 25.9C103.2 29.2 103.9 29.9 107.5 30V31.5H93V30C97 29.9 97.7 29.3 97.5 26L96.7 4.9L85.1 31.7H83.4L71.7 6.2V26C71.7 29.4 72.7 29.9 76.1 30V31.5H61.9V30C65.6 29.9 66.2 29.4 66.2 26V5.3L54 31.7H52.3L40.8 6.2L39.8 25.4C39.7 29 40.3 29.8 44.6 30V31.5H32.9V30C36.3 29.9 37 29.1 37.2 25.5L38.2 6.1C38.4 2.7 37.7 1.9 34 1.6Z',
  ],
}

function wordmark(x, y, height, ink = navy, accent = ochre) {
  const { x: left, y: top, scale, paths } = lettering
  return `<g transform="translate(${x} ${y}) scale(${height / 42})">
    <g transform="translate(21 21)">${symbol('standard', ink, accent)}</g>
    <g transform="translate(${left} ${top}) scale(${scale})" fill="${ink}">
      ${paths.map((path) => `<path d="${path}"/>`).join('')}
    </g>
  </g>`
}

module.exports = { wordmark, width, lettering }
