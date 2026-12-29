export function csv(rows) {
  const cell = (value) => {
    const clean = String(value ?? '')
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
    const prefix = /^[=+\-@＝＋－＠]/.test(clean) ? "'" : ''
    return '"' + prefix + clean.replaceAll('"', '""') + '"'
  }
  return '\uFEFF' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
}
export async function saveCsv(name, rows) {
  const { download } = await import('./ui.js')
  const url = URL.createObjectURL(new Blob([csv(rows)], { type: 'text/csv;charset=utf-8' }))
  download(name + '.csv', url)
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
