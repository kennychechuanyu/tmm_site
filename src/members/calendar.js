// Use only the public activity fields. Joining links never belong in a calendar attachment.
const stamp = (value) =>
  new Date(value)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z')
const escape = (text) =>
  text
    .replace(/\\/g, '\\\\')
    .replace(/\r\n?|\n/g, '\\n')
    .replace(/[;,]/g, '\\$&')
function fold(line) {
  const encoder = new TextEncoder()
  let bytes = 0,
    output = ''
  for (const char of line) {
    const size = encoder.encode(char).length
    if (bytes + size > 75) {
      output += '\r\n '
      bytes = 1
    }
    output += char
    bytes += size
  }
  return output
}
export function eventCalendar({ id, title, starts, ends }, pageURL) {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TMM Network//Activities//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    'UID:' + id + '@tmm-network',
    'DTSTAMP:' + stamp(Date.now()),
    'DTSTART:' + stamp(starts),
    'DTEND:' + stamp(ends),
    'SUMMARY:' + escape(title),
    'DESCRIPTION:Check My TMM for current times and joining instructions.',
    'URL:' + pageURL,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
    .map(fold)
    .join('\r\n')
}
