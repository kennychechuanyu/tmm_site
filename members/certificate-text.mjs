export const issuer = 'Theory, Model, Measurement Network'
export const attestation = 'The ' + issuer + ' certifies that'
export const privateCheck = 'Request a temporary review link from the recipient to verify the original PDF.'
export const ownerDisclosure = 'Self-approved by the TMM network owner'
const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' })

const service = {
  lead: 'served as Lead Organizer for',
  co: 'served as Co-organizer for',
  organizer: 'served as an organizer for',
  speaker: 'was a speaker at',
  panelist: 'served as a panelist at',
  moderator: 'served as moderator for',
  discussant: 'served as a discussant at',
  contributor: 'contributed to',
}
const participation = {
  reading: 'completed the TMM reading group',
  challenge: 'participated in the TMM challenge',
}

// The online format and standard programme descriptions apply only to the inaugural event.
export function certificateText(r) {
  const attendance = r.role === 'attendance'
  const purpose = attendance ? 'Attendance' : participation[r.role] ? 'Participation' : 'Academic Service'
  const action = attendance ? 'attended' : service[r.role]
  const verb = participation[r.role] || action + (r.inaugural ? ' the inaugural TMM webinar,' : '')
  const date = day.format(new Date(r.starts))
  const standard = {
    lead: 'Inaugural event organization',
    co: 'Inaugural event organization',
    moderator: 'Symposium moderation',
    attendance: 'Attended the online event on ' + date + '.',
  }
  const detail = r.inaugural && standard[r.role] === r.detail ? '' : r.detail
  const label = r.session_no ? 'Session ' + r.session_no : 'Record details'
  return {
    purpose,
    verb,
    title: r.title,
    when: (r.inaugural ? 'held online on ' : 'on ') + date + '.',
    issued: day.format(new Date(r.issued_at)),
    detail: detail ? label + '   ·   ' + detail : '',
  }
}
