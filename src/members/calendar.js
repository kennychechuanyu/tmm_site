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
export function eventCalendar(event, pageURL) {
  return agendaCalendar([event], () => pageURL)
}
export function agendaCalendar(events, url) {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TMM Network//Activities//EN',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:My TMM',
    ...events.flatMap(({ id, title, starts, ends, calendar_revision = 0 }) => [
      'BEGIN:VEVENT',
      'CLASS:PRIVATE',
      'SEQUENCE:' + calendar_revision,
      'UID:' + id + '@tmm-network',
      'DTSTAMP:' + stamp(Date.now()),
      'DTSTART:' + stamp(starts),
      'DTEND:' + stamp(ends),
      'SUMMARY:' + escape(title),
      'DESCRIPTION:Check My TMM for current times and joining instructions.',
      'URL:' + url(id),
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
    '',
  ]
    .map(fold)
    .join('\r\n')
}

// Only the follow-up goes into a personal calendar. The team notes stay in My TMM.
export function reminderCalendar({ id, title, followUp, revision }) {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TMM Network//Coordination//EN',
    'BEGIN:VEVENT',
    'UID:reminder-' + id + '@tmmpsych.org',
    'SEQUENCE:' + revision,
    'DTSTAMP:' + stamp(Date.now()),
    'DTSTART;VALUE=DATE:' + followUp.replaceAll('-', ''),
    'CLASS:PRIVATE',
    'TRANSP:TRANSPARENT',
    'SUMMARY:' + escape('TMM · ' + title),
    'URL:https://tmmpsych.org/my-tmm/#reminders',
    'BEGIN:VALARM',
    'TRIGGER:PT9H',
    'ACTION:DISPLAY',
    'DESCRIPTION:Review My TMM reminders',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
    .map(fold)
    .join('\r\n')
}
