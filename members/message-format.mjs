// Shared by the editor, My TMM and the mail worker. No HTML is accepted as input.
export const colors = {
  Ink: '#192f4a',
  Blue: '#1657a5',
  Teal: '#006961',
  Green: '#326124',
  Gold: '#875514',
  Red: '#a03233',
  Purple: '#6b4093',
  Grey: '#526172',
}

export function linkUrl(value) {
  if (
    typeof value !== 'string' ||
    value.length > 1024 ||
    !/^https:\/\//i.test(value) ||
    /[\u0000-\u0020\u007f\\<>"\u202a-\u202e\u2066-\u2069]/u.test(value)
  )
    return null
  try {
    const url = new URL(value)
    if (
      url.protocol === 'https:' &&
      url.hostname &&
      !url.username &&
      !url.password &&
      url.href.length <= 1024
    )
      return url.href
  } catch {}
  return null
}

export const fromText = (body = '') =>
  body.split(/\r\n?|\n/).map((text) => ({ kind: 'p', runs: text ? [{ text }] : [] }))

export function visibleText(lines) {
  return lines.map((line) => line.runs.map((r) => r.text).join('')).join('\n')
}

export function blocks(lines) {
  const groups = []
  for (const line of lines) {
    const last = groups.at(-1)
    if (['number', 'bullet'].includes(line.kind) && last?.kind === line.kind) last.lines.push(line)
    else groups.push({ kind: line.kind, lines: [line] })
  }
  return groups
}

export function plainText(lines) {
  return blocks(lines)
    .flatMap(({ kind, lines }) =>
      lines.map(({ runs }, i) => {
        const prefix = kind === 'bullet' ? '• ' : kind === 'number' ? i + 1 + '. ' : ''
        let text = prefix,
          label = ''
        for (const [j, run] of runs.entries()) {
          text += run.text
          if (run.href) {
            label += run.text
            if (runs[j + 1]?.href !== run.href) {
              if (linkUrl(label) !== linkUrl(run.href)) text += ' (' + run.href + ')'
              label = ''
            }
          }
        }
        return text
      }),
    )
    .join('\n')
    .trim()
}

export const messageText = ({ body, formatting }) =>
  formatting
    ? [plainText(formatting.message), formatting.signoff && plainText(formatting.signoff)]
        .filter(Boolean)
        .join('\n\n')
    : body
