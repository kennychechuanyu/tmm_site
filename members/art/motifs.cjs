// The same line figures are used beside names and on the two downloadable layouts.
const figures = {
  lead: [
    'M5 26 20 6 35 26',
    [[20, 6]],
    [
      [5, 26],
      [35, 26],
    ],
  ],
  co: [
    'M5 7 20 26 35 7',
    [
      [5, 7],
      [35, 7],
    ],
    [[20, 26]],
  ],
  organizer: [
    'M5 26 20 6 35 26Z',
    [[20, 6]],
    [
      [5, 26],
      [35, 26],
    ],
  ],
  moderator: ['M3 6C17 6 23 26 37 26M3 26C17 26 23 6 37 6', [[20, 16]]],
  panelist: [
    'M4 12Q20 28 36 12',
    [[20, 20]],
    [
      [4, 12],
      [36, 12],
    ],
  ],
  speaker: ['M4 26Q25 26 35 5M4 26Q15 6 35 5', [[4, 26]], [[35, 5]]],
  discussant: ['M5 16Q12 -4 30 10M35 16Q28 36 10 22', [[5, 16]], [[35, 16]]],
  contributor: [
    'M4 27 36 5',
    [[20, 16]],
    [
      [8, 11],
      [32, 21],
    ],
  ],
  reading: ['M3 7Q14 7 20 17Q26 7 37 7M3 17Q14 17 20 27Q26 17 37 17', [[20, 17]]],
  challenge: ['M2 27C23 27 17 5 38 5', [[20, 16]]],
  attendance: ['M4 16H36M20 5V27', [[20,16]], [[4,16],[36,16]]],
}

function motif(role, ink, accent) {
  const [lines, highlights, nodes = []] = figures[role]
  const points = (list, fill, r) =>
    list.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`).join('')
  return `<path d="${lines}" fill="none" stroke="${ink}" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round"/>
    ${points(nodes, ink, 3.2)}${points(highlights, accent, 4.25)}`
}

module.exports = { roles: Object.keys(figures), motif }
