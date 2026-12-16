const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('')
const coord = (x) => +x.toFixed(2)
const polar = (a, r, x = 0, y = 0) => [
  coord(x + r * Math.sin((a * Math.PI) / 180)),
  coord(y - r * Math.cos((a * Math.PI) / 180)),
]
function line(start, end, stroke, weight = 2) {
  return `<path d="M${start}L${end}" stroke="${stroke}" stroke-width="${weight}" fill="none"/>`
}
function star(x, y, r, color) {
  return `<path transform="translate(${x} ${y}) scale(${r / 10})" d="M0-10 C1-3 3-1 10 0 C3 1 1 3 0 10 C-1 3-3 1-10 0 C-3-1-1-3 0-10Z" fill="${color}" stroke="none"/>`
}
function both(shape) {
  return shape + `<g transform="scale(-1 1)">${shape}</g>`
}

function motif(role, { ink, paper, gilt, shade }) {
  const fine = (s, w = 2, c = ink) => `<path d="${s}" fill="none" stroke="${c}" stroke-width="${w}"/>`
  const form = (s, bg = paper, w = 4.8, c = ink) =>
    `<path d="${s}" fill="${bg}" stroke="${c}" stroke-width="${w}"/>`
  const pin = (x, y, r, bg = paper, w = 4, c = ink) =>
    `<circle cx="${x}" cy="${y}" r="${r}" fill="${bg}" stroke="${c}" stroke-width="${w}"/>`
  const ray = (a, r1, r2, y = 0, c = gilt, w = 2) => line(polar(a, r1, 0, y), polar(a, r2, 0, y), c, w)
  const design = {
    speaker: () => `
      ${both(repeat(7, (i) => ray(52 + i * 12.7, 56 + (i % 2) * 4, i % 2 ? 83 : 100, -13, gilt, 3)))}
      ${form('M-6 28 H6 V59 H-6Z', shade, 4)}
      ${form('M-23 59H23Q30 59 33 67H-33Q-30 59-23 59Z', ink)}
      ${fine('M-44 70H44', 3)}
      ${fine('M-44 -13V-5A44 44 0 0 0 44-5V-13', 6.5)}
      ${both(pin(44, -14, 5.5, shade, 3.8))}
      ${form('M-30-37A30 30 0 0 1 30-37V-7A30 30 0 0 1 -30-7Z', ink, 4)}
      ${form('M-25-37A25 25 0 0 1 25-37V-6A25 25 0 0 1 -25-6Z', paper, 0)}
      ${both(repeat(5, (i) => fine(`M5 ${-44 + 9 * i}H25`, 4.4)))}
      ${fine('M-6-58V-52 M0-58V-52 M6-58V-52 M-8 1V9 M0 1V10 M8 1V9', 3.3)}
      ${fine('M0-44V-8', 2.8, gilt)}
      ${pin(0, 39, 4, shade, 2.4)}`,
    panelist: () => `
      ${both(form('M-30-43Q-53-57-79-44C-103-32-106 0-80 17L-86 36L-60 24Q-36 27-22 14Z', shade, 4.7))}
      ${both(fine('M-77-22H-52 M-78-11H-52 M-71 0H-48', 3.4))}
      ${form('M-53-23Q-53-62 0-62T53-23Q53 6 19 15L0 34L-3 17Q-53 16-53-23Z', paper, 5)}
      ${form('M-44-23Q-44-53 0-53T44-23Q44 1 15 7L4 18L4 8Q-44 9-44-23Z', ink, 0)}
      ${repeat(3, (i) => pin(-19 + 19 * i, -21, 5, paper, 0))}
      ${both(fine('M-44 50Q-65 53-73 63Q0 77 73 63', 3.4, gilt))}
      ${fine('M-32 44H32L39 53H-39Z', 3.6)}
      ${fine('M0 45V52', 2.4)}`,
    moderator: () => `
      ${form('M0-65L7-52L3-42H-3L-7-52Z', shade, 3.8)}
      ${form('M-3-27L-6 45H6L3-27Z', shade, 4)}
      ${both(fine('M0-31C23-54 44-22 69-36', 5))}
      ${both(pin(63, -34, 5, paper, 3.5))}
      ${both(fine('M33 14L63-28L93 14M63-28V14', 3.2))}
      ${both(form('M31 14H95Q89 35 63 35Q37 35 31 14Z', ink, 3.6))}
      ${both(fine('M38 20H88', 2, shade))}
      ${pin(0, -32, 11, paper, 4.5)}${pin(0, -32, 4, gilt, 0)}
      ${form('M-11 45H11L21 57H-21Z', shade, 4)}
      ${form('M-24 57H24L31 66H-31Z', ink, 4)}
      ${fine('M-43 68H43', 3)}
      ${both(fine('M-30 48Q-55 54-80 48', 2, gilt))}`,
    organizer: () => `
      ${fine('M-90 52H90M-80 3H80M0-35V67', 1.8, gilt)}
      ${fine('M-83 52A83 83 0 0 1 83 52', 2.6, gilt)}
      ${fine('M-69 52A69 69 0 0 1 69 52', 1.4, gilt)}
      ${both(repeat(12, (i) => ray(35 + 5 * i, 73, i % 3 === 2 ? 83 : 78, 52, gilt, 1.8)))}
      ${both(fine('M-53 49L-60 67', 4.2))}
      ${both(form('M-4-44L-15-41L-51 25L-54 52L-42 45L-34 29L-32 21L-1-31Z', paper, 4.6))}
      ${both(form('M-13-34L-43 24L-49 31L-43 17Z', ink, 1.9))}
      ${both(fine('M-46 17L-35 22', 3.6))}
      ${form('M-6-54V-69H6V-54Z', ink, 4)}
      ${pin(0, -43, 17, paper, 4.7)}${pin(0, -43, 8, shade, 3)}
      ${fine('M-42 9H42', 3.8)}
      ${form('M-4 3H4V15H-4Z', shade, 3.1)}
      ${star(0, 52, 10, ink)}`,
    discussant: () => `
      ${fine('M-90 53C-54 12 1-9-3 10S-79 88-38 62Q-3 39 15 48T85 34', 3, gilt)}
      <g transform="rotate(39) translate(0 -5)">
      ${form('M-26-74H26L22-52H-22Z', ink, 4)}
      ${form('M-23-54H23V-42H-23Z', shade, 4)}
      ${form('M-19-42L-39 6Q-13 33 0 76Q13 33 39 6L19-42Z', paper, 5)}
      ${both(fine('M-14-31L-28 4L-16 20', 3))}
      ${fine('M0 6V71', 4)}
      ${pin(0, 0, 7, shade, 4)}
      </g>${star(-51, -32, 12, gilt)}`,
    contributor: () => `
      <g transform="rotate(-15)">${form('M-61-39H26V68H-61Z', shade, 4.3)}</g>
      <g transform="rotate(11)">${form('M-19-50H64V61H-19Z', paper, 4.3)}</g>
      ${form('M-45-67H19L45-41V52H-45Z', paper, 4.7)}
      ${form('M19-67V-41H45Z', shade, 4)}
      ${fine('M-28-39H3', 5)}
      ${repeat(4, (i) => fine(`M-28 ${-20 + 12 * i}H28`, 3))}
      ${fine('M-28 28H4', 3)}
      ${pin(38, 40, 20, ink, 3)}${star(38, 40, 15, shade)}`,
    challenge: () => `
      ${repeat(4, (i) => line([-74, 27 - i * 23], [80, 27 - i * 23], gilt, 1.4))}
      ${repeat(6, (i) => line([-49 + i * 24, -60], [-49 + i * 24, 50], gilt, 1.4))}
      ${fine('M-74-62V50H85', 5)}
      ${fine('M-64 28C-35 26-29 25-6-7S37-46 76-46', 5)}
      ${[
        [-50, 26],
        [-25, 12],
        [0, -15],
        [27, -37],
        [63, -46],
      ]
        .map(([x, y]) => pin(x, y, 6, paper, 3.7))
        .join('')}
      ${pin(48, 29, 25, ink, 2.5)}${fine('M36 28L45 37L61 19', 5, paper)}`,
    reading: () => `
      ${both(form('M0-27Q-36-44-88-32V46Q-31 34 0 58Z', shade, 4.8))}
      ${both(form('M0-33Q-31-59-75-52V34Q-26 27 0 55Z', paper, 4.9))}
      ${both(repeat(5, (i) => fine(`M-61 ${-33 + i * 12}Q-30 ${-34 + i * 12}-14 ${-23 + i * 12}`, 3)))}
      ${form('M28-48V-12L38-19L48-15V-53Z', ink, 2)}`,
  }
  return `<g stroke-linecap="round" stroke-linejoin="round">${design[role]()}</g>`
}
module.exports = { repeat, coord, polar, line, star, both, motif }
