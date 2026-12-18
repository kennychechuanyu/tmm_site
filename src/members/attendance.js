import { agree, app, area, change, fold, form, html } from './ui.js'

export function attendanceHelp(expanded = false) {
  const request = app.state.requests.find((r) => r.kind === 'attendance review' && !r.resolved_at)
  if (request)
    return html`<p>Attendance review pending for 15 October 2026. Check Certificates after review.</p>`
  return fold(
    'Missing an attendance certificate for 15 October 2026?',
    html`<p>
        For <em>Interpretability in Psychological Models</em>, we check actual attendance against the Teams
        report. If you used another email, a shared link or a different display name, ask us to check your
        entry.
      </p>
      ${form(
        'Request attendance review',
        html`
          ${area('detail', 'Your full name, Teams display name, event email and approximate time you attended (include time zone)', '', 1000)}
          ${agree('I attended this event. TMM may check the report and connect a private guest record to this account if I do not have a profile.')}
          <p>
            Only coordinators review this information. Leave out passwords, verification codes and meeting
            links.
          </p>
        `,
        (d) => change('requestAttendance', d, 'attendance'),
      )}`,
    expanded,
  )
}
