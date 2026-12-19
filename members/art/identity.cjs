// Coordinates are centred in a 42-unit square. Every use shares three axes and one centre.
const navy = '#132e50'
const ochre = '#b07a32'
const angles = [0, 60, 120]
const radius = 3.55
const ellipse = { rx: 8.15, ry: 18.65 }
const standard = angles.map((angle) => ({ ...ellipse, angle, weight: 1.95 }))
const small = angles.map((angle) => ({ rx: 8.55, ry: 18.5, angle, weight: 2.85 }))

// Fan the fine strokes equally to both sides of each main axis. The midline always
// coincides with the standard mark. Keep the centre clear at certificate size.
const engraved = angles.flatMap((angle) =>
  Array.from({ length: 9 }, (_, i) => {
    const t = (i - 4) / 4
    return {
      angle: angle + t * 5,
      rx: ellipse.rx + t * 1.05,
      ry: ellipse.ry - t * 1.35,
      weight: Math.abs(t) === 1 ? 0.19 : 0.115,
    }
  }),
)
const designs = {
  standard: { strokes: standard, radius },
  small: { strokes: small, radius: 4.1 },
  engraved: { strokes: engraved, radius },
}

function symbol(variant = 'standard', ink = navy, accent = ochre) {
  const { strokes, radius } = designs[variant]
  const number = (n) => +n.toFixed(4)
  const curves = strokes.map(
    ({ rx, ry, angle, weight }) =>
      `<ellipse rx="${number(rx)}" ry="${number(ry)}" transform="rotate(${angle})" stroke-width="${weight}"/>`,
  )
  return `<g fill="none" stroke="${ink}">${curves.join('')}</g><circle r="${radius}" fill="${accent}"/>`
}

module.exports = { navy, ochre, designs, symbol }
