// Coordinates are centred in a 42-unit square. Rotate each open arc around the gold point.
const navy = '#132e50'
const ochre = '#b07a32'
const angles = [0, 120, 240]
const centreY = 2.35
const offset = -4.65
const curve = 'M-7.468 -5.226A8.054 13.95 0 1 1 0 13.95'
const compact = 'M-6.975 -6.975A8.054 13.95 0 1 1 0 13.95'
const standard = angles.map((angle) => ({ angle, path: curve, weight: 2.1 }))
const small = angles.map((angle) => ({ angle, path: compact, weight: 2.95 }))

// The print engraving traces the same open arcs with a fine fan on either side.
const engraved = angles.flatMap((angle) =>
  Array.from({ length: 9 }, (_, i) => {
    const t = (i - 4) / 4
    return {
      angle: angle + t * 5,
      path: curve,
      scale: 1 + t * 0.045,
      weight: Math.abs(t) === 1 ? 0.19 : 0.115,
    }
  }),
)
const designs = {
  standard: { strokes: standard, radius: 3.35 },
  small: { strokes: small, radius: 3.6 },
  engraved: { strokes: engraved, radius: 3.35 },
}

function symbol(variant = 'standard', ink = navy, accent = ochre) {
  const { strokes, radius } = designs[variant]
  const curves = strokes.map(
    ({ angle, path, scale = 1, weight }) =>
      `<path d="${path}" transform="rotate(${angle}) scale(${scale}) translate(0 ${offset})" stroke-width="${weight}"/>`,
  )
  return `<g transform="translate(0 ${centreY})"><g fill="none" stroke="${ink}" stroke-linecap="round">${curves.join('')}</g><circle r="${radius}" fill="${accent}"/></g>`
}

module.exports = { navy, ochre, designs, centreY, offset, symbol }
